// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class AnswersTest {
    private val opts = listOf("The owner buys it and drops it in", "Use a different model the owner already owns", "Hold the shell for now")

    @Test fun loneKeysAndPunctuationAreNeverSent() {
        for (junk in listOf("?", "/", "K", "n", " ? ", "", "  ", "??", "/?", "…")) {
            assertNull(junk, Answers.typed(junk, opts))
            assertNull(junk, Answers.typed(junk))
            assertNotNull(junk, Answers.problem(junk, opts))
        }
    }

    @Test fun typedAnswersAreSentAsTyped() {
        assertEquals("Fix the flaky test first", Answers.typed("  Fix the flaky test first "))
        assertEquals("no", Answers.typed("no"))
        assertEquals("Hold the shell for now", Answers.typed("Hold the shell for now", opts))
    }

    @Test fun optionNumbersOnlyWhenThereIsSuchAnOption() {
        assertEquals("2", Answers.typed("2", opts))
        assertNull(Answers.typed("4", opts))
        assertNull(Answers.typed("1"))
    }

    @Test fun optionsAreSentInFull() {
        opts.forEachIndexed { i, o -> assertEquals(o, Answers.option(opts, i)) }
        assertNull(Answers.option(opts, 3))
        assertNull(Answers.option(emptyList(), 0))
        assertEquals("Go with your recommendation.", Answers.RECOMMENDATION)
    }
}
