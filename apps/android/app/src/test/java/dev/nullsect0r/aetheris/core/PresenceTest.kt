// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PresenceTest {
    @Test fun parsesTheServersAnswer() {
        val p = Presence.parse("""{"ok":true,"hold":true,"held_until":1797600000,"pushes_held_until":null,"active":[{"client":"web"}]}""")
        assertEquals(Presence(true, 1797600000), p)
        assertEquals(Presence(false, null), Presence.parse("""{"ok":true,"hold":false,"held_until":null}"""))
    }

    @Test fun unreadableMeansNotHeld() {
        assertEquals(Presence.NONE, Presence.parse("<html>502</html>"))
        assertEquals(Presence.NONE, Presence.parse("""{"ok":true,"pushes_held_until":1797600000}"""))   // an older server
    }

    @Test fun holdsOnlyWhileHeldAndNotStale() {
        assertTrue(Presence.holds(Presence(true, 2000), 1999))
        assertFalse(Presence.holds(Presence(true, 2000), 2000))
        assertFalse(Presence.holds(Presence(false, 2000), 1))
        assertFalse(Presence.holds(null, 1))
        assertTrue(Presence.holds(Presence(true, null), 1))
    }
}
