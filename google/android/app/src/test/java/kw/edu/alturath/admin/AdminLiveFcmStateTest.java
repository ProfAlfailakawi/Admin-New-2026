package kw.edu.alturath.admin;

import static org.junit.Assert.*;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class AdminLiveFcmStateTest {
    private static final long NOW = 1_800_000_000_000L;

    private static Map<String, String> valid() {
        Map<String, String> data = new HashMap<>();
        data.put("liveVersion", "1"); data.put("liveAction", "start"); data.put("liveKind", "bridge");
        data.put("liveKey", "a1b2c3d4"); data.put("liveExpiresAt", String.valueOf(NOW + 2_700_000));
        data.put("liveRole", "admin"); data.put("livePhase", "queue"); data.put("livePending", "2");
        data.put("liveSupport", "1"); data.put("liveLevel", "1"); data.put("liveOthers", "1");
        data.put("liveSince", "818510400"); data.put("liveAlert", "0");
        return data;
    }

    @Test public void serverDataMapsToFixedArabicMomentText() {
        AdminLiveFcmState state = AdminLiveFcmState.parse(valid(), NOW);
        assertNotNull(state);
        assertEquals("الرد الآلي متوقف", AdminLiveLogic.headline(state.pending + state.support, state.kind));
        assertEquals("واتساب يحتاج إعادة ربط · و1 غيرها", AdminLiveLogic.line(state.pending, state.support, state.others, state.kind));
        assertFalse(state.alert);
    }

    @Test public void malformedUnknownRoleFreeTextAndExpiredEventsAreRejected() {
        Map<String, String> data = valid();
        data.put("liveKind", "customer_name");
        assertNull(AdminLiveFcmState.parse(data, NOW));
        data = valid(); data.put("liveRole", "account@example.com");
        assertNull(AdminLiveFcmState.parse(data, NOW));
        data = valid(); data.put("livePending", "3 KD");
        assertNull(AdminLiveFcmState.parse(data, NOW));
        data = valid(); data.put("liveExpiresAt", String.valueOf(NOW));
        assertNull(AdminLiveFcmState.parse(data, NOW));
    }

    @Test public void partnerPayloadCannotCarryAnInboxOrBridgeMoment() {
        Map<String, String> data = valid();
        data.put("liveKind", "queue"); data.put("liveRole", "partner"); data.put("liveSupport", "-1");
        assertNotNull(AdminLiveFcmState.parse(data, NOW));
        data.put("liveKind", "bridge");
        assertNull(AdminLiveFcmState.parse(data, NOW));
        data.put("liveKind", "queue"); data.put("liveSupport", "1");
        assertNull(AdminLiveFcmState.parse(data, NOW));
    }
}
