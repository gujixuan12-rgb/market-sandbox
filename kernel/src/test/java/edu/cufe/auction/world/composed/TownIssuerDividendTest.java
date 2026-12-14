package edu.cufe.auction.world.composed;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import edu.cufe.auction.world.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import static org.junit.jupiter.api.Assertions.*;

/** 第九批：小镇开局（镇内循环）里六家公司按董事会流程现金分红；不调模型，人物动作走真实会话与排程入口。 */
class TownIssuerDividendTest {
    @TempDir Path dir;
    static final long DAY = 86_400_000L;
    static final String HYDRO = "hydro", HYDRO_MANAGER = "hydro-manager";
    static final ObjectMapper JSON = new ObjectMapper();
    static final String CONVENE = "issuer.dividend.convene", PROPOSE = "issuer.dividend.propose",
            AUTHORIZE = "issuer.dividend.authorize", AMEND = "issuer.dividend.amend";
    static final List<String> HYDRO_DIRECTORS = List.of("hydro-director-1", "hydro-director-2", "hydro-director-3",
            "hydro-director-4", "hydro-director-5");

    /** 任命水电经理、按 300 千瓦发电，逐日推进到累计利润不少于 minProfit。 */
    static void operateHydro(WorldRuntime w, BigDecimal minProfit) throws Exception {
        appointManager(w, HYDRO, HYDRO_DIRECTORS, HYDRO_MANAGER, "hy");
        long due = w.snapshot().timeMillis() + HydroDecisionTools.ACTION_MILLIS + 10;
        w.openRoleSession(HYDRO_MANAGER).hydroAction("hy-dispatch", "hy-dispatch-task", due, HYDRO,
                new HydroOperations.Request(HydroOperations.Action.DISPATCH_OUTPUT, Map.of("outputKw", "300")), HydroDecisionTools.ACTION_MILLIS);
        w.advanceTo(due);
        var dispatched = w.operationsRun().orElseThrow().report("hy-dispatch-task:finish");
        assertNotNull(dispatched);
        assertTrue(dispatched.accepted(), dispatched.reason());
        for (int i = 0; i < 30 && profit(w).compareTo(minProfit) < 0; i++) w.advanceTo(w.snapshot().timeMillis() + DAY);
        assertTrue(profit(w).compareTo(minProfit) >= 0, "水电累计利润 " + profit(w));
    }

    /** 主席发布任免材料、董事和候选人读完 → 召集任免会议 → 四人到会 → 材料 → 提案 → 赞成 → 实施；推进到任职起始。 */
    static void appointManager(WorldRuntime w, String company, List<String> directors, String manager, String prefix) throws Exception {
        long now = Math.max(w.snapshot().timeMillis(), 1L);
        String doc = prefix + "-appt-doc", meeting = prefix + "-appt-meeting";
        w.schedulePublishDocument(prefix + "-pub-a", prefix + "-pub-a-task", now + 10L, doc, directors.get(0),
                InformationModel.Audience.publicAudience(), "任免材料", "本公司任免实验材料", "本公司任免实验材料", 10L, List.of());
        List<String> readers = new java.util.ArrayList<>(directors);
        readers.add(manager);
        for (int i = 0; i < readers.size(); i++)
            w.scheduleStartReading(prefix + "-ra-" + i, prefix + "-ra-task-" + i, now + 60L + i * 2L, readers.get(i), doc, 1L);
        long at = now + 5_000L, startsAt = at + 6_000L;
        w.scheduleCompanyBoardConvene(prefix + "-ac", prefix + "-ac-task", at, company, directors.get(0), meeting,
                at + 50L, at + 100L, at + 3_000L, true);
        List<String> voters = directors.subList(0, 4);
        for (int i = 0; i < voters.size(); i++)
            w.scheduleCompanyBoardAttend(prefix + "-aa-" + i, prefix + "-aa-task-" + i, at + 10L + i, company, voters.get(i), meeting);
        w.scheduleCompanyBoardMaterial(prefix + "-am", prefix + "-am-task", at + 30L, company, directors.get(0), meeting, "m1", doc, 1L);
        w.scheduleCompanyBoardAppointmentProposal(prefix + "-ap", prefix + "-ap-task", at + 40L, company, directors.get(0), meeting,
                new BoardModel.AppointmentRequest(prefix + "-mgr", manager, company, RoleAccess.Role.COMPANY_MANAGER,
                        BoardModel.AppointmentAction.APPOINT, startsAt, startsAt + 90L * DAY));
        for (int i = 0; i < voters.size(); i++)
            w.scheduleCompanyBoardVote(prefix + "-av-" + i, prefix + "-av-task-" + i, at + 2_000L + i, company, voters.get(i), meeting,
                    BoardModel.Vote.YES, 1_000L);
        w.scheduleCompanyBoardImplement(prefix + "-ai", prefix + "-ai-task", at + 4_000L, company, directors.get(0), meeting);
        w.advanceTo(startsAt);
        assertEquals(BoardModel.MeetingStatus.IMPLEMENTED, w.boardOfCompany(company).orElseThrow().board().meeting(meeting).status());
    }

    static BigDecimal profit(WorldRuntime w) { return ComposedCompanyReport.of(w, HYDRO).profit(); }

    static void balanced(WorldRuntime w, String company) {
        assertTrue(ComposedCompanyReport.of(w, company).balanced(), company + " 报表不平衡");
    }

    /** t 之后第一个工作日的开盘前（除息日须在开盘前）。 */
    static long preopenAfter(long t) {
        long day = t / DAY + 1;
        while (day % 7 >= 5) day++;
        return day * DAY + 8 * 3_600_000L + 17_000L;
    }

    static DividendModel.SchemeRequest terms(WorldRuntime w, String scheme, String perShare, long ex, long pay) {
        String owner = w.snapshot().accounts().get("HY-CASH").ownerId();
        return new DividendModel.SchemeRequest(scheme, "HY1", owner, "HY-CASH", new BigDecimal(perShare), ex - 1000L, ex, pay);
    }

    /** 本公司分红报告里该任务的回报。 */
    static WorldRuntime.DividendReport report(WorldRuntime w, String taskId) {
        return w.dividendReports().stream().filter(r -> taskId.equals(r.taskId())).reduce((a, b) -> b).orElse(null);
    }

    /** 发布材料、董事读完 → 召集 → 到会 → 登记材料 → 提案；full 时再全体赞成并在关会后授权。返回授权（或提案）时刻。 */
    static long board(WorldRuntime w, String company, List<String> directors, String meeting, DividendModel.SchemeRequest terms,
                      String tag, boolean full) throws Exception {
        long now = w.snapshot().timeMillis();
        String chair = directors.get(0), doc = tag + "-doc";
        w.schedulePublishDocument(tag + "-pub", tag + "-pub-task", now + 10, doc, chair, InformationModel.Audience.publicAudience(),
                "分红方案材料", "本公司现金分红方案材料", "本公司现金分红方案材料", 10L, List.of());
        for (int i = 0; i < directors.size(); i++)
            w.scheduleStartReading(tag + "-read" + i, tag + "-rt" + i, now + 20 + i * 2L, directors.get(i), doc, 1L);
        w.advanceTo(now + 2000);
        w.openRoleSession(chair).issuerDividend(company, tag + "-meet", tag + "-meet-task", now + 3000, "CONVENE", meeting,
                now + 6000, now + 7000, now + 10500, null);
        for (int i = 0; i < directors.size(); i++)
            w.scheduleCompanyBoardAttend(tag + "-at" + i, tag + "-at-task" + i, now + 4000 + i, company, directors.get(i), meeting);
        w.scheduleCompanyBoardMaterial(tag + "-mat", tag + "-mat-task", now + 4500, company, chair, meeting, "material", doc, 1L);
        w.openRoleSession(chair).issuerDividend(company, tag + "-prop", tag + "-prop-task", now + 5000, "PROPOSE", meeting, 0, 0, 0, terms);
        w.advanceTo(now + 5500);
        balanced(w, company);
        if (!full) return now + 5000;
        for (int i = 0; i < directors.size(); i++)
            w.scheduleCompanyBoardVote(tag + "-v" + i, tag + "-v-task" + i, now + 9000 + i, company, directors.get(i), meeting,
                    BoardModel.Vote.YES, 1000);
        w.advanceTo(now + 10600);
        assertEquals(BoardModel.MeetingStatus.ADOPTED, w.boardOfCompany(company).orElseThrow().board().meeting(meeting).status());
        balanced(w, company);
        w.openRoleSession(chair).issuerDividend(company, tag + "-auth", tag + "-auth-task", now + 11000, "AUTHORIZE", meeting, 0, 0, 0, null);
        w.advanceTo(now + 11000);
        balanced(w, company);
        return now + 11000;
    }

    @Test void hydroBoardDividendRunsEveryStepBalancedAndReopensEqual() throws Exception {
        Path file = dir.resolve("hydro.journal");
        WorldRuntime.Snapshot end;
        final String scheme = "hy-div-1", meeting = "hy-div-meeting";
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true)) {
            assertEquals(Set.of("hydro", "mfg-tech", "mfg-versa", "aged-company", "resources", "digital-company"), w.townDividendCompanies());
            operateHydro(w, new BigDecimal("1500.00"));
            balanced(w, HYDRO);
            long now = w.snapshot().timeMillis(), ex = preopenAfter(now + DAY), pay = ex + 1;
            var good = terms(w, scheme, "0.01", ex, pay);
            var wrongAccount = new DividendModel.SchemeRequest("bad", "HY1", good.issuerOwnerId(), "RES-CASH", new BigDecimal("0.01"), ex - 1000L, ex, pay);
            assertThrows(IllegalArgumentException.class, () -> w.openRoleSession(HYDRO_DIRECTORS.get(0))
                    .issuerDividend(HYDRO, "bad", "bad-task", now + 100, "PROPOSE", meeting, 0, 0, 0, wrongAccount));
            assertThrows(IllegalArgumentException.class, () -> w.openRoleSession(HYDRO_DIRECTORS.get(1))
                    .issuerDividend(HYDRO, "nochair", "nochair-task", now + 100, "CONVENE", meeting, now + 1000, now + 2000, now + 3000, null));
            assertThrows(IllegalArgumentException.class, () -> w.openRoleSession(HYDRO_MANAGER)
                    .issuerDividend(HYDRO, "outsider", "outsider-task", now + 100, "CONVENE", meeting, now + 1000, now + 2000, now + 3000, null));

            board(w, HYDRO, HYDRO_DIRECTORS, meeting, good, "hd", true);
            var auth = report(w, "hd-auth-task");
            assertNotNull(auth, w.dividendReports().toString());
            assertTrue(auth.accepted(), auth.reason());
            assertEquals(DividendModel.Phase.AUTHORIZED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase());
            assertEquals(BoardModel.MeetingStatus.IMPLEMENTED, w.boardOfCompany(HYDRO).orElseThrow().board().meeting(meeting).status());
            assertNull(w.boardOfCompany("eng-a").orElseThrow().board().meeting(meeting), "分红会议只在水电董事会");

            w.advanceTo(ex - 1000L);
            assertEquals(DividendModel.Phase.REGISTERED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase());
            balanced(w, HYDRO);
            assertEquals(0, ComposedCompanyReport.of(w, HYDRO).liabilities().get("未付分红").signum());

            w.advanceTo(ex);
            var div = w.snapshot().dividends().orElseThrow();
            assertEquals(DividendModel.Phase.EX_BOOKED, div.schemes().get(scheme).phase(), w.dividendReports().toString());
            var claims = DividendModel.claims(div, scheme);
            BigDecimal total = claims.stream().map(DividendModel.Claim::face).reduce(BigDecimal.ZERO, BigDecimal::add);
            // 创始人股（HY-FOUNDER 的 40000 股）不参与：总额 = 每股 × 其余 60000 股，各持股人按持股数拿钱
            assertEquals(0, new BigDecimal("600.00").compareTo(total));
            assertTrue(claims.stream().noneMatch(c -> "HY-FOUNDER".equals(c.accountId())));
            assertEquals(60000L, claims.stream().mapToLong(DividendModel.Claim::quantity).sum());
            for (var claim : claims)
                assertEquals(0, new BigDecimal("0.01").multiply(BigDecimal.valueOf(claim.quantity())).compareTo(claim.face()), claim.claimId());
            var atEx = ComposedCompanyReport.of(w, HYDRO);
            assertTrue(atEx.balanced());
            assertEquals(0, total.compareTo(atEx.liabilities().get("未付分红")));
            assertEquals(0, total.negate().compareTo(atEx.equity().get("已宣告分红（累计）")));

            var before = w.snapshot();
            w.advanceTo(pay);
            assertEquals(DividendModel.Phase.SETTLED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase(), w.dividendReports().toString());
            assertEquals(before.accounts().get("HY-CASH").cash().subtract(total), w.snapshot().accounts().get("HY-CASH").cash());
            for (var claim : claims)
                assertEquals(before.accounts().get(claim.accountId()).cash().add(claim.face()), w.snapshot().accounts().get(claim.accountId()).cash());
            assertEquals(before.accounts().get("HY-FOUNDER").cash(), w.snapshot().accounts().get("HY-FOUNDER").cash(), "创始人账户派息后现金不变");
            var paid = ComposedCompanyReport.of(w, HYDRO);
            assertTrue(paid.balanced());
            assertEquals(0, paid.liabilities().get("未付分红").signum());
            assertEquals(0, total.negate().compareTo(paid.equity().get("已宣告分红（累计）")));
            w.advanceTo(w.snapshot().timeMillis() + DAY);
            balanced(w, HYDRO);
            end = w.snapshot();
        }
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true)) { assertEquals(end, w.snapshot()); }
    }

    @Test void limitsRejectExcessProfitLatePaymentAndCashFloor() throws Exception {
        Path file = dir.resolve("limits.journal");
        WorldRuntime.Snapshot end;
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true)) {
            operateHydro(w, new BigDecimal("1500.00"));
            // 1 超过可分配利润：提案即被拒，董事会没有方案
            BigDecimal tooMuch = profit(w).divide(new BigDecimal("60000"), 2, RoundingMode.CEILING).add(new BigDecimal("0.01"));
            long now = w.snapshot().timeMillis(), ex = preopenAfter(now + DAY);
            board(w, HYDRO, HYDRO_DIRECTORS, "hy-greedy", terms(w, "hy-greedy", tooMuch.toPlainString(), ex, ex + 1), "hg", false);
            var greedy = report(w, "hg-prop-task");
            assertNotNull(greedy, w.dividendReports().toString());
            assertFalse(greedy.accepted());
            assertEquals("EXCEEDS_DISTRIBUTABLE_PROFIT", greedy.reason());
            assertNull(w.boardOfCompany(HYDRO).orElseThrow().board().meeting("hy-greedy").dividendProposal());
            assertNull(w.snapshot().dividends().orElseThrow().schemes().get("hy-greedy"));

            // 2 付款日距授权超过 30 天：授权被拒
            now = w.snapshot().timeMillis(); ex = preopenAfter(now + DAY);
            board(w, HYDRO, HYDRO_DIRECTORS, "hy-late", terms(w, "hy-late", "0.01", ex, ex + 31 * DAY), "hl", true);
            var late = report(w, "hl-auth-task");
            assertNotNull(late, w.dividendReports().toString());
            assertFalse(late.accepted());
            assertEquals("PAY_DATE_TOO_FAR", late.reason());
            assertEquals(DividendModel.Phase.PROPOSED, w.snapshot().dividends().orElseThrow().schemes().get("hy-late").phase());

            // 3 经理把经营现金存进银行，只剩 10900。第一笔 600 授权后剩 10300 ≥ 10000，通过；
            //   第二笔 600 要连同第一笔（已授权未派息）一起扣：10900 − 600 − 600 = 9700 < 10000，被拒
            BigDecimal deposit = w.snapshot().accounts().get("HY-CASH").cash().subtract(new BigDecimal("10900.00"));
            long due = w.snapshot().timeMillis() + 100;
            w.openRoleSession(HYDRO_MANAGER).bankAction("hy-deposit", "hy-deposit-task", due, 1,
                    new WorldRoleSession.BankActionDraft("hy-deposit", edu.cufe.auction.world.bank.BankActions.Kind.DEPOSIT, "north", HYDRO,
                            deposit, 0, 0, "", "", "", ""));
            w.advanceTo(due);
            balanced(w, HYDRO);
            now = w.snapshot().timeMillis(); ex = preopenAfter(now + DAY);
            board(w, HYDRO, HYDRO_DIRECTORS, "hy-first", terms(w, "hy-first", "0.01", ex, ex + 1), "h1", true);
            var first = report(w, "h1-auth-task");
            assertNotNull(first, w.dividendReports().toString());
            assertTrue(first.accepted(), first.reason() + " 现金 " + w.snapshot().accounts().get("HY-CASH").cash());
            long ex2 = preopenAfter(ex);
            board(w, HYDRO, HYDRO_DIRECTORS, "hy-floor", terms(w, "hy-floor", "0.01", ex2, ex2 + 1), "hf", true);
            assertEquals(DividendModel.Phase.AUTHORIZED, w.snapshot().dividends().orElseThrow().schemes().get("hy-first").phase());
            var floor = report(w, "hf-auth-task");
            assertNotNull(floor, w.dividendReports().toString());
            assertFalse(floor.accepted());
            assertEquals("BELOW_CASH_FLOOR", floor.reason(), "现金 " + w.snapshot().accounts().get("HY-CASH").cash());
            balanced(w, HYDRO);
            end = w.snapshot();
        }
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true)) { assertEquals(end, w.snapshot()); }
    }

    static boolean offers(JsonNode input, String name) {
        for (var value : input.path("tools")) if (name.equals(value.path("name").asText())) return true;
        return false;
    }

    static JsonNode directorship(JsonNode input, String company) {
        for (var row : input.at("/engineering/directorships")) if (company.equals(row.path("companyPartyId").asText())) return row;
        return null;
    }

    /** 固定模型回复走本人正式决定入口，推进到动作完成并核对本人回执。 */
    static void decide(WorldRuntime w, String actor, String id, String tool, ObjectNode args) throws Exception {
        w.beginDecisionSession("session-" + id);
        var route = new DecisionModel.Route("trading", "key-1", "deepseek-flash", 1L, 40, 1_000_000, 2_048, 1);
        w.openDecisions("open-" + id, List.of(new DecisionRun.Request(actor, id, "wake", route)));
        var sent = w.dispatchLiveDecision("dispatch-" + id, id).call();
        assertNotNull(sent, id);
        assertTrue(sent.allowedTools().contains(tool), id + " " + sent.allowedTools());
        var body = JSON.createObjectNode().put("tool", tool);
        body.set("args", args);
        body.putObject("decision").put("objective", "person:" + actor).put("basis", "本次受控验证沿本人可选动作处理本公司分红议案")
                .put("reviewAfterMillis", 60_000);
        assertEquals("QUEUED", w.offerDecisionCallback(new DecisionModel.Reply(sent.runId(), sent.actionId(), sent.attemptId(),
                sent.attemptNo(), sent.recoveryGeneration(), body.toString(), DecisionModel.Usage.unknownCost(1, 50, 16), "fixture:town-dividend")));
        assertEquals(1, w.drainDecisionCallbacks());
        var ref = w.snapshot().decisions().orElseThrow().actionRef(sent.actionId());
        assertNotNull(ref, id);
        w.advanceTo(ref.dueMillis());
        var finish = w.snapshot().pending().stream().filter(t -> t.taskId().equals(ref.taskId() + ":finish")).findFirst();
        if (finish.isPresent()) w.advanceTo(finish.get().dueTimeMillis());
        var receipt = w.autonomyRoleObservation(actor).at("/engineering/deliberation/lastActionResult");
        assertEquals(id, receipt.path("actionId").textValue(), receipt::toString);
        assertTrue(receipt.path("accepted").asBoolean(), receipt::toString);
    }

    @Test void directorsUseIssuerDividendToolsThroughDecisions() throws Exception {
        Path file = dir.resolve("decide.journal");
        WorldRuntime.Snapshot end;
        final String meeting = "hy-decided", scheme = "hy-decided-1";
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true)) {
            operateHydro(w, new BigDecimal("1500.00"));
            String chair = HYDRO_DIRECTORS.get(0), member = HYDRO_DIRECTORS.get(1);
            var chairInput = w.autonomyRoleObservation(chair);
            assertTrue(offers(chairInput, CONVENE) && offers(chairInput, PROPOSE) && offers(chairInput, AUTHORIZE));
            assertFalse(offers(chairInput, AMEND));
            var memberInput = w.autonomyRoleObservation(member);
            assertTrue(offers(memberInput, PROPOSE));
            assertFalse(offers(memberInput, CONVENE) || offers(memberInput, AUTHORIZE));
            assertFalse(offers(w.autonomyRoleObservation(HYDRO_MANAGER), PROPOSE));
            var limits = directorship(chairInput, HYDRO).path("dividendLimits");
            assertEquals("HY1", limits.path("symbol").asText());
            assertEquals(60000, limits.path("outstandingShares").asLong());   // 创始人 40000 股不参与
            assertEquals("0.00", limits.path("committedDividends").asText());
            assertEquals("10000.00", limits.path("cashFloor").asText());
            assertTrue(new BigDecimal(limits.path("distributableProfit").asText()).compareTo(new BigDecimal("1500.00")) >= 0, limits::toString);
            assertTrue(directorship(chairInput, HYDRO).has("dividendProcedure"));

            long now = w.snapshot().timeMillis();
            String doc = "hy-decided-doc";
            w.schedulePublishDocument("hdd-pub", "hdd-pub-task", now + 10, doc, chair, InformationModel.Audience.publicAudience(),
                    "分红方案材料", "本公司现金分红方案材料", "本公司现金分红方案材料", 10L, List.of());
            for (int i = 0; i < HYDRO_DIRECTORS.size(); i++)
                w.scheduleStartReading("hdd-read" + i, "hdd-rt" + i, now + 20 + i * 2L, HYDRO_DIRECTORS.get(i), doc, 1L);
            w.advanceTo(now + 5000);
            long start = w.snapshot().timeMillis(), material = start + 120_000, opens = start + 150_000, closes = start + 240_000;
            decide(w, chair, "hdd-convene", CONVENE, JSON.createObjectNode().put("companyPartyId", HYDRO).put("meetingId", meeting)
                    .put("materialDeadline", material).put("opensAt", opens).put("closesAt", closes));
            assertEquals(BoardModel.Topic.DIVIDEND_AUTHORIZATION, w.boardOfCompany(HYDRO).orElseThrow().board().meeting(meeting).topic());
            long at = w.snapshot().timeMillis();
            for (int i = 0; i < HYDRO_DIRECTORS.size(); i++)
                w.scheduleCompanyBoardAttend("hdd-at" + i, "hdd-at-task" + i, at + 1000 + i, HYDRO, HYDRO_DIRECTORS.get(i), meeting);
            w.scheduleCompanyBoardMaterial("hdd-mat", "hdd-mat-task", at + 2000, HYDRO, chair, meeting, "material", doc, 1L);
            w.advanceTo(at + 2000);
            long ex = preopenAfter(closes + DAY);
            decide(w, member, "hdd-propose", PROPOSE, JSON.createObjectNode().put("companyPartyId", HYDRO).put("meetingId", meeting)
                    .put("schemeId", scheme).put("perShare", "0.01").put("recordAtMillis", ex - 1000L).put("exAtMillis", ex).put("payAtMillis", ex + 1));
            assertEquals(DividendModel.Phase.PROPOSED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase());
            assertEquals("HY-CASH", w.snapshot().dividends().orElseThrow().schemes().get(scheme).companyAccountId());
            assertTrue(directorship(w.autonomyRoleObservation(member), HYDRO).path("meetings").toString().contains("dividendRequest"));
            for (int i = 0; i < HYDRO_DIRECTORS.size(); i++)
                w.scheduleCompanyBoardVote("hdd-v" + i, "hdd-v-task" + i, opens + 10_000 + i, HYDRO, HYDRO_DIRECTORS.get(i), meeting,
                        BoardModel.Vote.YES, 1000);
            w.advanceTo(closes + 1);
            assertEquals(BoardModel.MeetingStatus.ADOPTED, w.boardOfCompany(HYDRO).orElseThrow().board().meeting(meeting).status());
            decide(w, chair, "hdd-authorize", AUTHORIZE, JSON.createObjectNode().put("companyPartyId", HYDRO).put("meetingId", meeting));
            assertEquals(DividendModel.Phase.AUTHORIZED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase());
            balanced(w, HYDRO);
            w.advanceTo(ex + 1);
            assertEquals(DividendModel.Phase.SETTLED, w.snapshot().dividends().orElseThrow().schemes().get(scheme).phase(), w.dividendReports().toString());
            balanced(w, HYDRO);
            end = w.snapshot();
        }
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true)) { assertEquals(end, w.snapshot()); }
    }

    @Test void nonTownLoopArchiveStillRejectsHydroDividendConvene() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("town-v6.journal"), true, false)) {
            assertTrue(w.townDividendCompanies().isEmpty());
            var before = w.snapshot();
            assertThrows(IllegalArgumentException.class, () -> w.openRoleSession(HYDRO_DIRECTORS.get(0))
                    .issuerDividend(HYDRO, "c", "c-task", 10_000, "CONVENE", "m", 11_000, 12_000, 13_000, null));
            assertEquals(before, w.snapshot());
        }
        try (var w = ComposedIndustryScenario.openIssuerDividendOperating(dir.resolve("issuer.journal"))) {
            assertTrue(w.townDividendCompanies().isEmpty());
            assertThrows(IllegalArgumentException.class, () -> w.openRoleSession("investor")
                    .issuerDividend(HYDRO, "c", "c-task", 10_000, "CONVENE", "m", 11_000, 12_000, 13_000, null));
        }
    }
}
