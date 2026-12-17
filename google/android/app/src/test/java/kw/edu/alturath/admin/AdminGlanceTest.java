package kw.edu.alturath.admin;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.nio.file.Files;
import java.nio.file.Paths;
import org.json.JSONObject;
import org.junit.Test;

public class AdminGlanceTest {
    /** The fixture the server test also reads: both sides agree on the fields. */
    private static AdminGlance fixture() throws Exception {
        return AdminGlance.parse(new JSONObject(new String(
            Files.readAllBytes(Paths.get("../../../src/tests/fixtures/admin-glance-reading.json")), "UTF-8")));
    }

    /** 2026-12-17 12:00 in Kuwait. */
    private static final long NOW = 1797498000000L;

    @Test public void readsTheServersReading() throws Exception {
        AdminGlance g = fixture();
        assertEquals(2, g.pending);
        assertEquals(1, (int) g.support);
        assertEquals(3, g.total());
        assertEquals(3, g.waiting.size());
        assertEquals("2026-12-17", g.day);
        assertEquals(AdminGlance.Health.NEEDS_YOU, g.health());
    }

    @Test public void aPartnerNeverSeesConversations() throws Exception {
        AdminGlance g = AdminGlance.parse(new JSONObject("{\"role\":\"partner\",\"pending\":1,\"support\":4,\"link\":\"down\","
            + "\"waiting\":[{\"kind\":\"chat\",\"since\":1},{\"kind\":\"order\"}]}"));
        assertNull(g.support);
        assertEquals(1, g.total());
        assertEquals(1, g.waiting.size());
        assertEquals(AdminGlance.Health.GOOD, g.health());
    }

    @Test public void heatGoesWithTheWait() {
        assertEquals(AdminGlance.Heat.CLEAR, AdminGlance.heat(0, 0, NOW));
        assertEquals(AdminGlance.Heat.NEW, AdminGlance.heat(1, NOW - 9 * 60_000, NOW));
        assertEquals(AdminGlance.Heat.LONG, AdminGlance.heat(1, NOW - 10 * 60_000, NOW));
        assertEquals(AdminGlance.Heat.LATE, AdminGlance.heat(1, NOW - 30 * 60_000, NOW));
    }

    @Test public void yesterdaysCountIsNotTodays() throws Exception {
        AdminGlance g = fixture();
        assertEquals("2026-12-17", AdminGlance.kuwaitDay(NOW));
        assertEquals(g.today, (int) g.todayCount(NOW));
        assertNull(g.todayCount(NOW + 86_400_000));
    }

    @Test public void clockIsKuwaitsAndAbsolute() {
        assertEquals("12:00 م", AdminGlance.clock(NOW, NOW));
        assertEquals("أمس 12:00 م", AdminGlance.clock(NOW - 86_400_000, NOW));
        assertEquals("قبل 3 أيام", AdminGlance.clock(NOW - 3 * 86_400_000L, NOW));
    }

    @Test public void midnightIsAMoment() throws Exception {
        long[] moments = AdminGlance.parse(new JSONObject("{\"pending\":0}")).moments(NOW);
        assertArrayEquals(new long[] {NOW + 12 * 3600_000L}, moments);
    }

    @Test public void nothingToReadIsNoFace() throws Exception {
        assertNull(AdminGlance.parse(null));
        assertNull(AdminGlance.parse(new JSONObject("{}")));
    }
}
