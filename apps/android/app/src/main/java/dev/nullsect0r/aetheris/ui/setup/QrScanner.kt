// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)

package dev.nullsect0r.aetheris.ui.setup

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.IconAction
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton
import java.util.concurrent.Executors

/**
 * Full-screen QR scanner for the pairing code on the website's Settings → Devices. Asks for the
 * camera when it opens; calls [onResult] once with the first QR text it reads.
 */
@Composable
fun QrScanner(onResult: (String) -> Unit, onClose: () -> Unit) {
    val ctx = LocalContext.current
    var granted by remember { mutableStateOf(ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    var denied by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> granted = ok; denied = !ok }
    LaunchedEffect(Unit) { if (!granted) ask.launch(Manifest.permission.CAMERA) }

    Box(Modifier.fillMaxSize().background(Ae.c.ink)) {
        if (granted) CameraPreview(onResult)
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconAction(AeIcons.Close, "Close the scanner", onClose)
                Text("Scan the pairing QR", style = AeType.name, color = Ae.c.bone)
            }
            Spacer(Modifier.weight(1f))
            Box(Modifier.align(Alignment.CenterHorizontally).size(240.dp).border(2.dp, Ae.c.accentBright))
            Spacer(Modifier.weight(1f))
            Text(
                when {
                    denied -> "Camera access is off. Allow it in the phone's settings, or type the code instead."
                    else -> "Point the camera at the QR under the code on your instance's Settings → Devices page."
                },
                style = AeType.small, color = Ae.c.bone,
                modifier = Modifier.fillMaxWidth().background(Ae.c.scrim).padding(12.dp),
            )
            if (denied) {
                Spacer(Modifier.height(8.dp))
                SecondaryButton("Type the code instead", onClose, Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun CameraPreview(onResult: (String) -> Unit) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val executor = remember { Executors.newSingleThreadExecutor() }
    var done by remember { mutableStateOf(false) }
    val reader = remember {
        MultiFormatReader().apply { setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE), DecodeHintType.TRY_HARDER to true)) }
    }
    DisposableEffect(Unit) { onDispose { executor.shutdown() } }
    AndroidView(
        factory = { c ->
            val view = PreviewView(c).apply { scaleType = PreviewView.ScaleType.FILL_CENTER }
            val future = ProcessCameraProvider.getInstance(c)
            future.addListener({
                val provider = future.get()
                val preview = Preview.Builder().build().also { it.surfaceProvider = view.surfaceProvider }
                val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                analysis.setAnalyzer(executor) { img ->
                    val text = decode(reader, img)
                    img.close()
                    if (text != null && !done) {
                        done = true
                        ContextCompat.getMainExecutor(c).execute { onResult(text) }
                    }
                }
                runCatching {
                    provider.unbindAll()
                    provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
                }
            }, ContextCompat.getMainExecutor(c))
            view
        },
        modifier = Modifier.fillMaxSize(),
        onRelease = { runCatching { ProcessCameraProvider.getInstance(ctx).get().unbindAll() } },
    )
}

/** The Y plane is a grey image; zxing reads QR codes from it directly. */
private fun decode(reader: MultiFormatReader, img: ImageProxy): String? {
    val plane = img.planes.firstOrNull() ?: return null
    val buf = plane.buffer
    val stride = plane.rowStride
    val w = img.width
    val h = img.height
    val data = ByteArray(stride * h)
    buf.rewind()
    buf.get(data, 0, minOf(data.size, buf.remaining()))
    return runCatching {
        val src = PlanarYUVLuminanceSource(data, stride, h, 0, 0, w, h, false)
        reader.decodeWithState(BinaryBitmap(HybridBinarizer(src))).text
    }.getOrNull().also { reader.reset() }
}
