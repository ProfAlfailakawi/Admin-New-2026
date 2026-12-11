package kw.edu.alturath.admin;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AdminLiveLogicTest {

    @Test
    public void arabicPluralsWithLatinDigits() {
        assertEquals("شيء واحد بانتظارك", AdminLiveLogic.headline(1));
        assertEquals("شيئان بانتظارك", AdminLiveLogic.headline(2));
        assertEquals("5 أشياء بانتظارك", AdminLiveLogic.headline(5));
        assertEquals("11 شيئًا بانتظارك", AdminLiveLogic.headline(11));
        assertEquals(AdminLiveLogic.TITLE_CLEAR, AdminLiveLogic.headline(0));
    }

    @Test
    public void aPartnerLineHasNoInbox() {
        assertEquals("طلبات تنتظر الدفع: 3", AdminLiveLogic.line(3, -1));
        assertEquals("طلبات تنتظر الدفع: 3، محادثات تحتاج موظفًا: 0", AdminLiveLogic.line(3, 0));
    }

    @Test
    public void theServersWaitingTimeIsRead() {
        assertEquals(1_796_817_600_000L, AdminLiveLogic.sinceMillis(818_510_400L));
        assertEquals(0L, AdminLiveLogic.sinceMillis(0));
    }

    @Test
    public void soundOnlyForSomethingNewAndClaimOnlyForTheManager() {
        assertTrue(AdminLiveLogic.alerts(1, 2));
        assertFalse(AdminLiveLogic.alerts(2, 2));
        assertTrue(AdminLiveLogic.offersClaim("admin", 1, 34));
        assertFalse(AdminLiveLogic.offersClaim("partner", 1, 34));
        assertFalse(AdminLiveLogic.offersClaim("admin", 0, 34));
        assertFalse(AdminLiveLogic.offersClaim("admin", 1, 30));
    }

    @Test
    public void aPageNotLoadedIsNotASignOut() {
        assertTrue(AdminLiveLogic.signedOut("signed-out"));
        assertFalse(AdminLiveLogic.signedOut(""));
        assertFalse(AdminLiveLogic.signedOut("null"));
    }

    @Test
    public void theDemoAndNobodyAreNoAccount() {
        assertEquals("", AdminLiveLogic.account("demo"));
        assertEquals("", AdminLiveLogic.account("null"));
        assertEquals("", AdminLiveLogic.account(null));
        assertEquals("u1", AdminLiveLogic.account("u1"));
    }
}
