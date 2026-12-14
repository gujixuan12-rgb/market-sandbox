package edu.cufe.auction.world.composed;

// 步骤E新增
import edu.cufe.auction.world.*;
import edu.cufe.auction.world.bank.BankContext;
import edu.cufe.auction.world.bank.BankInvariants;
import edu.cufe.auction.world.bank.BankState;
import edu.cufe.auction.world.bank.CashFreeze;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

/** 步骤 E：新小镇开局（20 股并 1 股、按第一期每股净资产上市、老房贷）。不调模型。 */
class TownListingMortgageTest {
    @TempDir Path dir;
    static final long DAY = 86_400_000L;

    static BigDecimal total(Map<String, CashLedger.CashAccount> accounts) {
        return accounts.values().stream().map(CashLedger.CashAccount::cash).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    static BankState bank(WorldRuntime w) { return w.bankOf().orElseThrow().decode(w.snapshot().accounts()).state(); }

    @Test void 合股后每家五千股且每个持股账户正好是原来的二十分之一() throws Exception {
        OpeningRegistry old, now;
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v7.journal"), true, true)) { old = w.openingRegistry().orElseThrow(); }
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v8.journal"), true, true, true)) {
            now = w.openingRegistry().orElseThrow();
            assertEquals(RunManifest.TOWN_LOOP_LISTING_V8_RUN_ID, w.profile().manifest().policyRunId());
            assertEquals(TownListing.VERSION, w.profile().manifest().dataVersions().get(TownListing.KEY));
            assertEquals(TownMortgages.VERSION, w.profile().manifest().dataVersions().get(TownMortgages.KEY));
        }
        assertEquals(old.securities().size(), now.securities().size());
        for (var s : now.securities()) {
            assertEquals(5000L, s.issuedShares(), s.symbol());
            assertEquals(old.security(s.symbol()).initialReferencePrice(), s.initialReferencePrice());
            assertEquals(5000L, now.allocations().stream().filter(a -> a.symbol().equals(s.symbol())).mapToLong(OpeningRegistry.ShareAllocation::quantity).sum());
        }
        assertEquals(old.allocations().size(), now.allocations().size());
        for (int i = 0; i < old.allocations().size(); i++) {
            var a = old.allocations().get(i); var b = now.allocations().get(i);
            assertEquals(a.accountId(), b.accountId()); assertEquals(a.symbol(), b.symbol());
            assertEquals(a.quantity(), b.quantity() * 20, a.accountId() + " " + a.symbol());
        }
        // 不是 20 倍数的持股直接拒绝
        var bad = new OpeningRegistry(old.parties(), old.owners(), List.of(new OpeningRegistry.Security("X1", "hydro", 30, new BigDecimal("10.00"))),
                List.of(new OpeningRegistry.ShareAllocation("HY-FOUNDER", "X1", 30, new BigDecimal("10.0000"), OpeningRegistry.ShareClass.FLOAT)));
        assertThrows(IllegalStateException.class, () -> TownListing.consolidate(bad));
    }

    @Test void 旧开局的清单和股数不变() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v7.journal"), true, true)) {
            var data = w.profile().manifest().dataVersions();
            assertFalse(data.containsKey(TownListing.KEY)); assertFalse(data.containsKey(TownListing.SHARES_KEY)); assertFalse(data.containsKey(TownMortgages.KEY));
            assertEquals(100_000L, w.openingRegistry().orElseThrow().security("HY1").issuedShares());
            assertTrue(w.listingReferences().isEmpty());
            assertEquals(0, bank(w).gl("north", "PAIDIN").negate().compareTo(new BigDecimal("200000.00")));
        }
    }

    // 以下正文取自 v8-full-02 第一期真实报表（栖构工程的那份是新开局补了合计行之后的样子）
    static final Map<String, String> BODIES = Map.of(
            "hydro", "水电经营报表 company=hydro period=1 capturedAt=2592000000\n资产=63119.42 负债=0.00 权益=63119.42\n发电=50155.800000 交付=39265.000000 应收=336.96 运维=2160.00 折旧=246.58\n",
            "resources", "资源经营报表 company=resources period=1 capturedAt=2592000000\n资产=49450.00 负债=0.00 权益=49450.00\n累计外部收入=0.00 累计销售成本=0.00\n",
            "aged-company", "aged公司期末报表 company=aged-company period=1 capturedAt=2592000000\n资产=38500.00 负债=0.00 权益=38500.00\n实际经营量={\"companyCash\":38500.00,\"assets\":38500.00,\"liabilities\":0.00,\"equity\":38500.00}\n",
            "digital-company", "digital公司期末报表 company=digital-company period=1 capturedAt=2592000000\n资产=28490.00 负债=0.00 权益=28490.00\n实际经营量={\"companyCash\":7440.00,\"equity\":28490.00}\n",
            "mfg-tech", "制造公司期末报表（EXP 实验账，未按会计准则校准）\n权益：\n  开局资本（EXP 历史资本）=60000.00\nA=66500.00 L=0.00 E=66500.00 balanced=true\n",
            "mfg-versa", "制造公司期末报表（EXP 实验账，未按会计准则校准）\n资产：\n  经营现金=58948.00\nA=61544.00 L=0.00 E=61544.00 balanced=true\n",
            "north", "银行期末报表（EXP 实验账，未按监管口径校准）\n已记权益：\n  PAIDIN=200000.00\n账面权益合计=200000.00（已记权益 + 未结转累计损益）\nA=200200.31 L=200.31 E=200000.00 balanced=true\n",
            "eng-a", "周期报表\n公司=eng-a\n期间=1\n截至=2592000000\n现金=14760.00\n合同资产=0.00\n应收=0.00\n质保应收=0.00\n减值=0.00\n应付=160.00\n累计收入=0.00\n累计成本=0.00\n合同数=1\n履约成本=400.00\n合同负债=0.00\n资产=15160.00 负债=160.00 权益=15000.00");

    static InformationModel.Document doc(String company, String body, long at) {
        return new InformationModel.Document(TownListing.statementDocId(company), company + "-manager", InformationModel.Audience.publicAudience(),
                List.of(new InformationModel.DocumentVersion(1, "周期披露 " + company + " 第1期", body, "发行人 " + company + " 第1期", at, 1000L, List.of())));
    }

    @Test void 上市参考价按各行业第一期报表的每股净资产() throws Exception {
        OpeningRegistry registry;
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v8.journal"), true, true, true)) { registry = w.openingRegistry().orElseThrow(); }
        long listing = 35 * DAY;
        List<InformationModel.Document> docs = new ArrayList<>();
        BODIES.forEach((company, body) -> { if (!company.equals("resources")) docs.add(doc(company, body, 31 * DAY)); });
        docs.add(doc("resources", BODIES.get("resources"), listing + 5));            // 开市以后才公布：不算
        var refs = TownListing.references(registry, docs, listing, RunManifest.TOWN_DORMANT_SYMBOLS);
        assertFalse(refs.containsKey("MS1")); assertFalse(refs.containsKey("PH1"));
        Map<String, String> expected = Map.of("HY1", "12.62", "AGED", "7.70", "DIGITAL", "5.70", "MT1", "13.30", "MV1", "12.31",
                "BNK1", "40.00", "CUFE-A", "3.00", "RESOURCE", "10.00");
        expected.forEach((symbol, price) -> assertEquals(new BigDecimal(price), refs.get(symbol).price(), symbol));
        assertFalse(refs.get("RESOURCE").bookValue());
        assertTrue(refs.get("RESOURCE").note().contains("沿用开局参考价"));
        assertTrue(refs.get("HY1").bookValue());
        // 开市前公布就按它定：资源 49450 / 5000 = 9.89
        docs.set(docs.size() - 1, doc("resources", BODIES.get("resources"), 31 * DAY));
        assertEquals(new BigDecimal("9.89"), TownListing.references(registry, docs, listing, RunManifest.TOWN_DORMANT_SYMBOLS).get("RESOURCE").price());
        // 读不出权益、权益为负：沿用开局参考价 / 最低 0.01
        assertNull(TownListing.equityOf("周期报表\n现金=1.00"));
        docs.removeIf(d -> d.docId().equals(TownListing.statementDocId("hydro")));
        docs.add(doc("hydro", "资产=10.00 负债=900.00 权益=-890.00", 31 * DAY));
        var low = TownListing.references(registry, docs, listing, RunManifest.TOWN_DORMANT_SYMBOLS);
        assertEquals(new BigDecimal("0.01"), low.get("HY1").price());
        // 定价用登记：参考价和开局成本一起换，持股不变
        var priced = TownListing.repriced(registry, refs);
        assertEquals(new BigDecimal("12.62"), priced.security("HY1").initialReferencePrice());
        assertEquals(registry.allocations().size(), priced.allocations().size());
    }

    @Test void 开市前没有第一期报告时上市价沿用开局参考价且价格带按它算() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v8.journal"), true, true, true)) {
            w.advanceTo(35 * DAY + 9 * 3_600_000L);
            var refs = w.listingReferences();
            assertEquals(8, refs.size());
            assertEquals(new BigDecimal("15.00"), refs.get("BNK1").price());
            assertTrue(refs.values().stream().noneMatch(TownListing.Reference::bookValue));
        }
    }

    @Test void 老房贷开局银行三态平_全镇现金不变() throws Exception {
        BigDecimal cash7;
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v7.journal"), true, true)) { cash7 = total(w.snapshot().accounts()); }
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v8.journal"), true, true, true)) {
            var plans = TownMortgages.plans();
            assertTrue(plans.size() >= 20 && plans.size() <= 30, "有房贷的户数 " + plans.size());
            BigDecimal principal = plans.stream().map(TownMortgages.Plan::principal).reduce(BigDecimal.ZERO, BigDecimal::add);
            var bank = bank(w);
            assertEquals(List.of(), BankInvariants.check(bank, w.snapshot().accounts()));
            assertEquals(0, principal.compareTo(TownMortgages.loanTotal(bank)));
            // 选项 C：负债侧同额历史融资（SUBT2，债权人镇集市），银行权益仍是 20 万
            assertEquals(0, principal.compareTo(TownMortgages.fundingBalance(bank)));
            assertEquals(0, new BigDecimal("200000.00").compareTo(bank.bookEquity("north")));
            assertEquals(0, new BigDecimal("-200000.00").compareTo(bank.gl("north", "PAIDIN")));
            assertEquals(0, cash7.compareTo(total(w.snapshot().accounts())));
            assertEquals(0, new BigDecimal("200000.00").compareTo(w.snapshot().accounts().get("RSV-NORTH").cash()));
            for (var p : plans) {
                assertTrue(TownLife.mortgaged(p.n()));
                assertEquals(0, bank.depositOf("north", p.person()).signum());
                assertTrue(p.months() >= 96 && p.months() <= 300);
                // 月供 = 每天住房开销 × 30；本金 = 月供按期利率 4.5%×30/365 倒推的现值
                assertEquals(BigDecimal.valueOf(TownLife.dailyHousing(p.n()) * 30).setScale(2, java.math.RoundingMode.HALF_UP), p.monthly());
                double r = 0.045 * 30 / 365, pv = p.monthly().doubleValue() * (1 - Math.pow(1 + r, -p.months())) / r;
                assertEquals(pv, p.principal().doubleValue(), 0.05);
            }
            // 周账单不再含住房（房贷）一类
            var p = plans.get(0);
            long with = TownLife.billCents(p.n(), 13, 1.0), without = TownLife.billCents(p.n(), 13, 1.0, true);
            assertEquals(Math.round(TownLife.billBreakdown(p.n(), 13)[TownLife.HOUSING] * 100), with - without, 1);
        }
    }

    @Test void 到期扣一期月供_利息先扣其余还本_通道户归零() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v8.journal"), true, true, true)) {
            var p = TownMortgages.plans().stream().min(Comparator.comparingLong(TownMortgages.Plan::firstDueDay)).orElseThrow();
            long due = p.firstDueDay();
            w.advanceTo(due * DAY + 1);
            var before = w.snapshot(); var bank0 = bank(w);
            BigDecimal principal0 = bank0.loan("north", p.person()).tranche(p.trancheId()).onbook();
            w.advanceTo(due * DAY + 3);
            var after = w.snapshot(); var bank1 = bank(w);
            BigDecimal paidOut = before.accounts().get(p.cashAccount()).cash().subtract(after.accounts().get(p.cashAccount()).cash());
            BigDecimal principal1 = bank1.loan("north", p.person()).tranche(p.trancheId()).onbook();
            double interest = p.principal().doubleValue() * 0.045 * due / 365;
            // 日结不碰居民现金户：这户少的钱就是一期月供；利息按天数算，其余全部还本
            assertEquals(0, p.monthly().compareTo(paidOut), "扣款 " + paidOut);
            assertEquals(interest, p.monthly().subtract(principal0.subtract(principal1)).doubleValue(), 0.02, "利息");
            assertEquals(0, bank1.depositOf("north", p.person()).signum());
            assertEquals(List.of(), BankInvariants.check(bank1, after.accounts()));
            assertEquals(0, total(before.accounts()).compareTo(total(after.accounts())));
            var st = TownMortgages.status(p.person(), bank1);
            assertEquals(1, st.paid()); assertEquals(0, st.overdue());
            assertNotNull(w.snapshot().pending());
        }
    }

    @Test void 钱不够就逾期_一分不扣_连续三期经理看得到_提前还款冲本金() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v8.journal"), true, true, true)) {
            var decoded = w.bankOf().orElseThrow().decode(w.snapshot().accounts());
            var config = decoded.config();
            BankState bank = decoded.state();
            var p = TownMortgages.plans().get(0);
            Map<String, CashLedger.CashAccount> accounts = new TreeMap<>(w.snapshot().accounts());
            var own = accounts.get(p.cashAccount());
            BigDecimal kept = own.cash();
            // 把这户的现金挪到镇集市（全镇总数不变），模拟手头没钱
            accounts.put(p.cashAccount(), new CashLedger.CashAccount(own.ownerId(), new BigDecimal("10.00"), own.source()));
            var market = accounts.get("RESIDENT-SERVICES");
            accounts.put("RESIDENT-SERVICES", new CashLedger.CashAccount(market.ownerId(), market.cash().add(kept).subtract(new BigDecimal("10.00")), market.source()));
            BigDecimal before = total(accounts);
            for (int k = 0; k < 3; k++) {
                long day = p.firstDueDay() + 30L * k;
                var s = TownMortgages.settle(day, day * DAY + 2, 1000 + k, bank.runId(), bank, config, accounts, CashFreeze.none());
                assertTrue(s.notices().stream().anyMatch(n -> n.taskId().startsWith("town-mortgage:" + p.person() + ":") && !n.accepted()));
                assertEquals(0, accounts.get(p.cashAccount()).cash().compareTo(s.accounts().get(p.cashAccount()).cash()), "逾期一分不扣");
                bank = s.bank(); accounts = new TreeMap<>(s.accounts());
            }
            var st = TownMortgages.status(p.person(), bank);
            assertEquals(3, st.overdue()); assertEquals(3, st.consecutive());
            assertEquals(0, p.monthly().multiply(BigDecimal.valueOf(3)).compareTo(st.arrears()));
            assertEquals(List.of(), BankInvariants.check(bank, accounts));
            var view = new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode();
            TownMortgages.describeBank(view, bank, (p.firstDueDay() + 61) * DAY);
            assertEquals(p.trancheId(), view.path("householdMortgages").path("overdueThreeOrMore").path(0).path("loanId").asText());
            var page = new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode();
            TownMortgages.describe(page, p, bank, (p.firstDueDay() + 61) * DAY);
            assertEquals(3, page.path("mortgage").path("consecutiveOverdue").asInt());
            assertTrue(page.path("mortgage").path("warning").asText().contains("欠"));
            // 钱回来了：下一期连欠款一起扣，欠款清零
            accounts.put(p.cashAccount(), new CashLedger.CashAccount(own.ownerId(), kept, own.source()));
            market = accounts.get("RESIDENT-SERVICES");
            accounts.put("RESIDENT-SERVICES", new CashLedger.CashAccount(market.ownerId(), market.cash().subtract(kept).add(new BigDecimal("10.00")), market.source()));
            long day = p.firstDueDay() + 90;
            BigDecimal cash0 = accounts.get(p.cashAccount()).cash();
            var s = TownMortgages.settle(day, day * DAY + 2, 2000, bank.runId(), bank, config, accounts, CashFreeze.none());
            assertEquals(0, p.monthly().multiply(BigDecimal.valueOf(4)).compareTo(cash0.subtract(s.accounts().get(p.cashAccount()).cash())));
            bank = s.bank(); accounts = new TreeMap<>(s.accounts());
            st = TownMortgages.status(p.person(), bank);
            assertEquals(0, st.arrears().signum()); assertEquals(0, st.consecutive()); assertEquals(1, st.paid());
            assertEquals(0, before.compareTo(total(accounts)));
            // 提前还款：同一套命令，利息先冲，其余还本，通道户归零
            BigDecimal onbook = bank.loan("north", p.person()).tranche(p.trancheId()).onbook();
            long at = day * DAY + 10;
            var ctx = new BankContext(bank.runId(), config.fingerprint(), 3000, at);
            var pre = TownMortgages.prepay(bank, accounts, config, ctx, CashFreeze.none(), p, "town-mortgage:" + p.person() + ":prepay:1", new BigDecimal("500.00"), at);
            assertTrue(pre.ok(), pre.reason());
            BigDecimal drop = onbook.subtract(pre.bank().loan("north", p.person()).tranche(p.trancheId()).onbook());
            assertTrue(drop.compareTo(new BigDecimal("499.00")) > 0 && drop.compareTo(new BigDecimal("500.00")) <= 0, "还本 " + drop);
            assertEquals(0, pre.bank().depositOf("north", p.person()).signum());
            assertEquals(List.of(), BankInvariants.check(pre.bank(), pre.accounts()));
            assertEquals(0, before.compareTo(total(pre.accounts())));
            // 现金不够的提前还款被拒，什么都不动
            var no = TownMortgages.prepay(pre.bank(), pre.accounts(), config, ctx, CashFreeze.none(), p, "town-mortgage:" + p.person() + ":prepay:2", new BigDecimal("99999999.00"), at);
            assertFalse(no.ok());
            assertEquals(pre.accounts(), no.accounts());
        }
    }

    @Test void 新开局跑四十天重开逐帧一致() throws Exception {
        Path file = dir.resolve("replay.journal");
        WorldRuntime.Snapshot end;
        BigDecimal cash0;
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true, true)) {
            cash0 = total(w.snapshot().accounts());
            w.advanceTo(40 * DAY + 3);
            end = w.snapshot();
            assertEquals(0, cash0.compareTo(total(end.accounts())));
            var bank = bank(w);
            assertEquals(List.of(), BankInvariants.check(bank, end.accounts()));
            int paid = 0;
            for (var p : TownMortgages.plans()) paid += TownMortgages.status(p.person(), bank).paid();
            assertTrue(paid >= TownMortgages.plans().size(), "四十天里每户至少还过一期：" + paid);
            assertNotNull(w.operationsRun().orElseThrow());
        }
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true, true)) { assertEquals(end, w.snapshot()); }
        assertThrows(java.io.IOException.class, () -> ComposedIndustryScenario.openTownMarket(file, true, true, false));
    }
}
