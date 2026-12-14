package edu.cufe.auction.world.composed;

import edu.cufe.auction.world.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import static org.junit.jupiter.api.Assertions.*;

/**
 * 第九批：岚醴酒业分红除息后，酒业每个经营动作自带的 A = L + E 自检（BALANCE）仍然通过。
 * 酒要先采购、到下一期才到货、酿一期才能发货，第三期末才有终端收入，所以这个测试要推进约 92 天（较慢）。
 */
class TownAgedDividendTest {
    @TempDir Path dir;
    static final long DAY = 86_400_000L, PERIOD = 30 * DAY;
    static final String AGED = "aged-company", MANAGER = "aged-manager", CASH = "aged-company-cash";
    static final List<String> DIRECTORS = List.of("aged-company-director-1", "aged-company-director-2", "aged-company-director-3",
            "aged-company-director-4", "aged-company-director-5");

    static Map<String, String> fields(String... values) {
        var map = new TreeMap<String, String>();
        for (int i = 0; i < values.length; i += 2) map.put(values[i], values[i + 1]);
        return map;
    }

    /** 主席发布材料、董事读完 → 召集 → 四人到会 → 材料 → 预算或任免提案 → 赞成 → 实施。 */
    static void meeting(WorldRuntime w, String prefix, boolean appointment, List<BoardModel.BudgetLine> lines) throws Exception {
        long now = w.snapshot().timeMillis();
        String doc = prefix + "-doc", meeting = prefix + "-meeting";
        w.schedulePublishDocument(prefix + "-pub", prefix + "-pub-task", now + 10, doc, DIRECTORS.get(0), InformationModel.Audience.publicAudience(),
                "材料", "本公司实验材料", "本公司实验材料", 10L, List.of());
        List<String> readers = new ArrayList<>(DIRECTORS);
        readers.add(MANAGER);
        for (int i = 0; i < readers.size(); i++) w.scheduleStartReading(prefix + "-r" + i, prefix + "-rt" + i, now + 60 + i * 2L, readers.get(i), doc, 1L);
        long at = now + 5000, startsAt = at + 6000;
        w.scheduleCompanyBoardConvene(prefix + "-c", prefix + "-c-task", at, AGED, DIRECTORS.get(0), meeting, at + 50, at + 100, at + 3000, appointment);
        for (int i = 0; i < 4; i++) w.scheduleCompanyBoardAttend(prefix + "-a" + i, prefix + "-a-task" + i, at + 10 + i, AGED, DIRECTORS.get(i), meeting);
        w.scheduleCompanyBoardMaterial(prefix + "-m", prefix + "-m-task", at + 30, AGED, DIRECTORS.get(0), meeting, "m1", doc, 1L);
        if (appointment) w.scheduleCompanyBoardAppointmentProposal(prefix + "-p", prefix + "-p-task", at + 40, AGED, DIRECTORS.get(0), meeting,
                new BoardModel.AppointmentRequest(prefix + "-mgr", MANAGER, AGED, RoleAccess.Role.COMPANY_MANAGER, BoardModel.AppointmentAction.APPOINT,
                        startsAt, startsAt + 300 * DAY));
        else w.scheduleCompanyBoardBudgetProposal(prefix + "-p", prefix + "-p-task", at + 40, AGED, DIRECTORS.get(0), meeting, lines);
        for (int i = 0; i < 4; i++) w.scheduleCompanyBoardVote(prefix + "-v" + i, prefix + "-v-task" + i, at + 2000 + i, AGED, DIRECTORS.get(i), meeting,
                BoardModel.Vote.YES, 1000L);
        w.scheduleCompanyBoardImplement(prefix + "-i", prefix + "-i-task", at + 4000, AGED, DIRECTORS.get(0), meeting);
        w.advanceTo(appointment ? startsAt : at + 4000);
        assertEquals(BoardModel.MeetingStatus.IMPLEMENTED, w.boardOfCompany(AGED).orElseThrow().board().meeting(meeting).status());
    }

    /** 经理的一次经营动作；返回经营回报（BALANCE 自检失败会在这里以拒绝原因出现）。 */
    static CompanyOperationsRun.ReportEntry aged(WorldRuntime w, String id, AgedOperations.Action action, String... values) throws Exception {
        long due = w.snapshot().timeMillis() + AgedDecisionTools.ACTION_MILLIS + 10;
        w.openRoleSession(MANAGER).agedAction(id, id + "-task", due, AGED, new AgedOperations.Request(action, fields(values)), AgedDecisionTools.ACTION_MILLIS);
        w.advanceTo(due);
        var result = w.operationsRun().orElseThrow().report(id + "-task:finish");
        assertNotNull(result, id);
        return result;
    }

    static void accepted(CompanyOperationsRun.ReportEntry result) {
        assertTrue(result.accepted(), result.reason());
    }

    @Test void agedOperatingActionsPassBalanceAfterExDividendAndPayment() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("aged.journal"), true, true)) {
            List<BoardModel.BudgetLine> lines = new ArrayList<>();
            for (long p = 0; p < 6; p++) {
                lines.add(new BoardModel.BudgetLine(p, BoardModel.BudgetCategory.PROCUREMENT, new BigDecimal("100000.00")));
                lines.add(new BoardModel.BudgetLine(p, BoardModel.BudgetCategory.PRODUCTION_LABOR, new BigDecimal("100000.00")));
            }
            meeting(w, "agb", false, lines);
            meeting(w, "aga", true, null);
            accepted(aged(w, "order", AgedOperations.Action.ORDER_RAW, "orderId", "raw-1", "units", "700"));
            w.advanceTo(PERIOD + 1);
            accepted(aged(w, "receive", AgedOperations.Action.RECEIVE_RAW, "orderId", "raw-1"));
            accepted(aged(w, "produce", AgedOperations.Action.PRODUCE, "batchId", "batch-1", "units", "700"));
            w.advanceTo(2 * PERIOD + 1);
            accepted(aged(w, "ship", AgedOperations.Action.SHIP, "shipmentId", "ship-1", "channelId", AgedIndustryConfig.CHANNEL, "units", "700"));
            w.advanceTo(3 * PERIOD + 1);
            BigDecimal profit = ComposedCompanyReport.of(w, AGED).profit();
            assertTrue(profit.compareTo(new BigDecimal("1500.00")) >= 0, "酒业累计利润 " + profit);

            long now = w.snapshot().timeMillis(), ex = TownIssuerDividendTest.preopenAfter(now + DAY), pay = ex + 1;
            String owner = w.snapshot().accounts().get(CASH).ownerId(), scheme = "aged-div-1";
            var terms = new DividendModel.SchemeRequest(scheme, AgedIndustryConfig.SYMBOL, owner, CASH, new BigDecimal("0.01"), ex - 1000L, ex, pay);
            TownIssuerDividendTest.board(w, AGED, DIRECTORS, "aged-div-meeting", terms, "ad", true);
            assertEquals(DividendModel.Phase.AUTHORIZED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase(), w.dividendReports().toString());

            w.advanceTo(ex);
            assertEquals(DividendModel.Phase.EX_BOOKED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase());
            var atEx = ComposedCompanyReport.of(w, AGED);
            assertTrue(atEx.balanced());
            assertEquals(0, new BigDecimal("600.00").compareTo(atEx.liabilities().get("未付分红")));
            accepted(aged(w, "price-after-ex", AgedOperations.Action.SET_PRICE, "channelId", AgedIndustryConfig.CHANNEL, "priceCents", "4100"));
            TownIssuerDividendTest.balanced(w, AGED);

            w.advanceTo(Math.max(pay, w.snapshot().timeMillis()));
            assertEquals(DividendModel.Phase.SETTLED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase(), w.dividendReports().toString());
            accepted(aged(w, "price-after-pay", AgedOperations.Action.SET_PRICE, "channelId", AgedIndustryConfig.CHANNEL, "priceCents", "4200"));
            var paid = ComposedCompanyReport.of(w, AGED);
            assertTrue(paid.balanced());
            assertEquals(0, paid.liabilities().get("未付分红").signum());
            assertEquals(0, new BigDecimal("-600.00").compareTo(paid.equity().get("已宣告分红（累计）")));
        }
    }
}
