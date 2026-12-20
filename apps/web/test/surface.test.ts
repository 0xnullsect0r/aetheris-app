// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { surfaceFor, SURFACES } from "@/lib/surface";

const DESKTOP_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Safari/537.36";
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro XL) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Mobile Safari/537.36";
const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";

describe("the web app's surface", () => {
  it("desktop browser, desktop window: desktop-web", () => {
    expect(surfaceFor({ mobileHint: false, userAgent: DESKTOP_UA, width: 1440 })).toBe("desktop-web");
    expect(surfaceFor({ userAgent: DESKTOP_UA, width: 900 })).toBe("desktop-web");
  });
  it("a phone or tablet browser, or a phone-sized window: mobile-web", () => {
    expect(surfaceFor({ mobileHint: true, userAgent: DESKTOP_UA, width: 1440 })).toBe("mobile-web");
    expect(surfaceFor({ userAgent: ANDROID_UA, width: 412 })).toBe("mobile-web");
    expect(surfaceFor({ userAgent: IPAD_UA, width: 1180 })).toBe("mobile-web");
    expect(surfaceFor({ userAgent: DESKTOP_UA, width: 390 })).toBe("mobile-web");
  });
  it("every value is one the orchestrator accepts", () => {
    expect(SURFACES).toEqual(["desktop-web", "mobile-web", "mobile-app", "desktop-sidebar", "desktop-app", "launcher-search", "launcher-chat"]);
  });
});
