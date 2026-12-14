package edu.cufe.auction.world;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 镇内循环的每日结算：把钱在“镇集市”、各公司的客户池、各公司付出去的收款户之间搬一遍。
 *
 * <p>三步，都只是现有现金账户之间的转账，全镇现金总数不变：</p>
 * <ol>
 *   <li>扫回：各公司付给供应商、运维、承包方的钱回到镇集市（它们是镇上人的工资和小生意的收入）。
 *       其中一部分算作这些生意自己要买的电、设备和 AI 服务，记到相应公司的客户池名下。</li>
 *   <li>拨款：按规则层算出的前一天居民开销，加上第一步记下的公司之间的买卖，从镇集市拨进各公司的客户池。
 *       公司要按自己的规则交了货，才能从池里收到钱。</li>
 *   <li>溢出：客户池里等不到货的钱超过上限的部分，回到镇集市（转去镇上的小生意）。</li>
 * </ol>
 *
 * <p>公司自己的经营现金户和银行准备金户一概不碰。</p>
 */
public final class TownLoop {
    /** 清单键与冻结版本。 */
    static final String KEY = "town-loop", VERSION = "demand-rules-v7-dividends-seed-" + TownLife.SEED;   // 第九批（六家公司董事会分红，见 TownDividends）：第八批及以前的小镇存档要用旧内核重开
    /** 镇外的客商：小镇和外面做买卖的对手（来买酒、设备、药、电，在线买 AI 服务；镇上也从它那里进货）。它账上的钱不算镇里流通的钱。 */
    public static final String OUTSIDE_OWNER = "town-outside", OUTSIDE = "TOWN-OUTSIDE";
    private static final String OUTSIDE_NAME = "镇外的客商";
    private static final BigDecimal OUTSIDE_CASH = new BigDecimal("2000000.00");
    /** 镇上的小生意从镇外进货：居民花在小生意上的钱，这么多（万分数）流到镇外。 */
    private static final int IMPORT_BP = 500;
    /** 云岫数智付出去的服务成本里，这么多（万分数）是从镇外买的云资源，钱流到镇外。 */
    private static final int CLOUD_BP = 1500;
    private static final String DIGITAL_OPS = "digital-ops-cash";

    /** 在开局登记里加上镇外的客商和它的账户。 */
    public static OpeningRegistry registerOutside(List<CashLedger.OpeningAccount> accounts, OpeningRegistry registry) {
        var parties = new ArrayList<>(registry.parties());
        parties.add(new OpeningRegistry.Party(OUTSIDE_OWNER, OpeningRegistry.PartyKind.ORGANIZATION, OUTSIDE_NAME));
        var owners = new ArrayList<>(registry.owners());
        owners.add(new OpeningRegistry.PropertyOwner(OUTSIDE_OWNER, OpeningRegistry.OwnerKind.ORGANIZATION, OUTSIDE_OWNER));
        accounts.add(new CashLedger.OpeningAccount(OUTSIDE, OUTSIDE_OWNER, OUTSIDE_CASH, "EXP镇外客商的历史储蓄：来镇上买东西、在线买服务时花出来，镇上从外面进货、买云资源时流回去"));
        return new OpeningRegistry(parties, owners, registry.securities(), registry.allocations());
    }

    /** 账面盈亏里算作“多了（少了）现金”的份额。 */
    private static final double PAPER_GAIN_SHARE = 0.6;

    /**
     * 股市对居民花钱的影响。
     * @param shift 各现金账户名下的持股折成“相当于多了（少了）多少现金”（元）：
     *              持股按开局参考价算比开局多（少）的部分全额计入（买股票不算变穷，卖了的钱已经在账上），
     *              按最新成交价比按参考价多（少）的账面盈亏计入六成
     * @param mood 全镇的心气倍数，见 {@link TownLife#moodFactor}
     */
    public record Wealth(Map<String, Double> shift, double mood) {
        /** 没有股市或没有成交：不起作用。 */
        public static final Wealth NONE = new Wealth(Map.of(), 1.0);

        /** @param n 户号 @return 这一户的持股折成的现金增减（元） */
        public double shiftOf(int n) { return shift.getOrDefault(HouseholdMarketOpening.accountId(n), 0.0); }
    }

    /**
     * @param registry 开局登记（开局持股和参考价） @param lots 现在的持股批次
     * @param prices 各证券现在的价格（最新成交价，没成交过就是开局参考价）；停用的两只不要放进来
     * @return 财富效应的输入；没有任何一只的价格离开参考价、持股也没变时，各户增减为 0、心气为 1
     */
    public static Wealth wealth(OpeningRegistry registry, List<SecuritiesLedger.Lot> lots, Map<String, BigDecimal> prices) {
        Map<String, Double> shift = new java.util.TreeMap<>();
        double cap = 0, capAtReference = 0;
        for (var security : registry.securities()) {
            BigDecimal reference = security.initialReferencePrice(), price = prices.get(security.symbol());
            if (reference == null || reference.signum() <= 0 || price == null) continue;
            capAtReference += reference.doubleValue() * security.issuedShares();
            cap += price.doubleValue() * security.issuedShares();
        }
        for (var allocation : registry.allocations()) {
            var security = registry.security(allocation.symbol());
            if (security == null || security.initialReferencePrice() == null || !prices.containsKey(allocation.symbol())) continue;
            shift.merge(allocation.accountId(), -allocation.quantity() * security.initialReferencePrice().doubleValue(), Double::sum);
        }
        for (var lot : lots) {
            var security = registry.security(lot.symbol());
            BigDecimal price = prices.get(lot.symbol());
            if (security == null || security.initialReferencePrice() == null || price == null || lot.remaining() <= 0) continue;
            double reference = security.initialReferencePrice().doubleValue();
            shift.merge(lot.accountId(), lot.remaining() * (reference + PAPER_GAIN_SHARE * (price.doubleValue() - reference)), Double::sum);
        }
        return new Wealth(java.util.Collections.unmodifiableMap(shift), capAtReference == 0 ? 1.0 : TownLife.moodFactor(cap / capAtReference));
    }

    /** @param accounts 现金账户 @return 全镇居民“花钱跟着钱包走”的平均倍数（按各户原来的账单大小加权） */
    static double walletFactor(Map<String, CashLedger.CashAccount> accounts) {
        return walletFactor(accounts, Wealth.NONE);
    }

    /** 同上，加上股市的影响。 */
    static double walletFactor(Map<String, CashLedger.CashAccount> accounts, Wealth wealth) {
        double sum = 0, weight = 0;
        for (int n = 1; n <= 100; n++) {
            var account = accounts.get(HouseholdMarketOpening.accountId(n));
            if (account == null) continue;
            double w = HouseholdLife.essentialBill(100, n).doubleValue();
            sum += w * TownLife.spendingFactor(account.cash(), wealth.shiftOf(n), wealth.mood(), n); weight += w;
        }
        return weight == 0 ? 1.0 : sum / weight;
    }
    /** 镇集市：就是原来代发工资、代收生活费的社区服务账户。 */
    static final String MARKET = HouseholdLife.SERVICES;
    static final long DAY = 86_400_000L;
    /** 镇集市至少留这么多钱发工资，拨款不动它。 */
    private static final BigDecimal MARKET_FLOOR = new BigDecimal("100000.00");
    private static final BigDecimal ZERO = new BigDecimal("0.00");
    /** 镇上的小生意把收入的百分之几（万分数）花在电、设备、AI 服务上。 */
    private static final int TOWN_POWER_BP = 200, TOWN_EQUIP_BP = 120, TOWN_AI_BP = 80;

    /** 一个客户池：账户、对应规则层的哪个收款方（没有为 -1）、分到这个收款方的钱的万分之几、上限、溢出的钱去哪。 */
    private record Pool(String account, int payee, int shareBp, BigDecimal cap, String overflowTo) { }

    /** 一个只进不出的收款户，以及它收到的钱里有百分之几（万分数）要再花在电、设备、AI 服务上。 */
    private record Sink(String account, int powerBp, int equipBp, int aiBp) { }

    // 顺序有讲究：水电池溢出的钱先进火电池，所以水电排在火电前面。
    // 水电池只留两周的电费：水电交不出电、收不走的电费，溢出给朔川资源的火电；火电也接不住的，才回镇集市。
    // 医药的钱一成二留给创新药：创新药没过审批之前卖不了，这笔钱等不到货就回镇集市。
    private static final List<Pool> POOLS = List.of(
            new Pool("HY-GRID", TownLife.HYDRO, 10_000, new BigDecimal("12000.00"), "RES-GRID"),
            new Pool("RES-GRID", -1, 0, new BigDecimal("20000.00"), MARKET),
            new Pool("RES-COAL-CUSTOMER", TownLife.RESOURCES, 10_000, new BigDecimal("30000.00"), MARKET),
            new Pool("EXT-CUST-AUTO", TownLife.TECH, 10_000, new BigDecimal("50000.00"), MARKET),
            new Pool("EXT-CUST-UTIL", TownLife.PHARMA, 8_800, new BigDecimal("40000.00"), MARKET),
            new Pool("EXT-CUST-UTIL-NEW", TownLife.PHARMA, 1_200, new BigDecimal("8000.00"), MARKET),
            new Pool("aged-terminal-cash", TownLife.AGED, 10_000, new BigDecimal("60000.00"), MARKET),
            new Pool("digital-customer-cash", TownLife.DIGITAL, 10_000, new BigDecimal("40000.00"), MARKET),
            new Pool("ENG-A-CUS", TownLife.ENG, 10_000, new BigDecimal("60000.00"), MARKET));
    /** 酒的参考价：经理定价高过它，居民买得少。 */
    private static final double LIQUOR_REFERENCE = 40.0;

    private static final List<Sink> SINKS = List.of(
            new Sink("HY-OPS", 0, 1000, 500), new Sink("RES-OPS", 1000, 800, 300), new Sink("RES-CONVERTER", 0, 500, 0),
            new Sink("RES-CONTRACTOR", 0, 500, 0), new Sink("ENG-A-OPS", 500, 500, 200), new Sink("ENG-A-SUP", 500, 500, 200),
            new Sink("aged-supplier-cash", 800, 0, 300), new Sink("aged-conversion-cash", 800, 0, 300), new Sink("aged-fixed-cash", 800, 0, 300),
            new Sink("EXT-CERTIFIER", 0, 0, 0), new Sink("EXT-CONTRACTOR", 0, 500, 0),
            new Sink("digital-ops-cash", 3500, 3000, 0), new Sink("digital-lab-cash", 2000, 3000, 0),
            new Sink("MFG-TECH-OPS", 1500, 0, 500), new Sink("MFG-STRUCT-OPS", 1500, 500, 500), new Sink("MFG-VERSA-OPS", 1200, 500, 500),
            new Sink("EXT-SUP-METAL", 800, 300, 0), new Sink("EXT-SUP-RESIN", 800, 300, 0), new Sink("EXT-SUP-CHEM", 800, 300, 0));

    /** 公司付人工的收款户 → 平常一个月付多少人工费（元）。这些户每天只扫回三十分之一，余额约等于最近一个月的人工费。 */
    private static final Map<String, Double> PAYROLL = Map.of("HY-OPS", 2200.0, "RES-OPS", 4600.0, "MFG-TECH-OPS", 5100.0,
            "MFG-VERSA-OPS", 9100.0, "aged-conversion-cash", 3600.0, "digital-ops-cash", 11000.0);
    /** 雇主 → 它付人工的收款户。银行没有这样的户，工程还没接进循环，这两家的员工工资仍跟着镇集市走。 */
    private static final Map<String, String> EMPLOYER = Map.of("清峦水电", "HY-OPS", "朔川资源", "RES-OPS", "澄曜光联", "MFG-TECH-OPS",
            "循证医药", "MFG-VERSA-OPS", "岚醴酒业", "aged-conversion-cash", "云岫数智", "digital-ops-cash");
    /** 开局头这么多天公司还没开起工来，员工按原工资发，不往下降。 */
    private static final long PAYROLL_GRACE_DAYS = 45;

    /** @param employer 雇主的名字 @return 这家公司员工的工资是否跟着公司的人工费走 */
    static boolean payrollLinked(String employer) { return employer != null && EMPLOYER.containsKey(employer); }

    /**
     * 工资跟着雇主的开工走：公司最近一个月付出去的人工费是平常的几成，员工的工资就是原来的几成，限在六成到一倍六之间。
     * @param employer 雇主的名字 @param accounts 现金账户 @param day 世界日 @return 工资倍数；不是这六家公司的员工返回 NaN
     */
    static double employerFactor(String employer, Map<String, CashLedger.CashAccount> accounts, long day) {
        String account = employer == null ? null : EMPLOYER.get(employer);
        if (account == null || !accounts.containsKey(account)) return Double.NaN;
        double factor = Math.min(1.6, Math.max(0.6, accounts.get(account).cash().doubleValue() / PAYROLL.get(account)));
        return day < PAYROLL_GRACE_DAYS ? Math.max(1.0, factor) : factor;
    }

    private TownLoop() { }

    /** 一笔搬钱的记录。 */
    record Transfer(String from, String to, String amount, String purpose) { }

    /** 一次结算的结果：候选账户和这次搬的每一笔。 */
    record Result(Map<String, CashLedger.CashAccount> accounts, List<Transfer> transfers) { }

    /**
     * @param day 世界日（第 day 天零点后结算，居民开销取前一天的）
     * @param accounts 结算前的现金账户
     * @param liquorPrice 岚醴酒业现在的寄售价；没有为 null
     * @return 候选账户和转账清单；总额不变
     */
    static Result settle(long day, Map<String, CashLedger.CashAccount> accounts, BigDecimal liquorPrice) {
        return settle(day, accounts, liquorPrice, Wealth.NONE);
    }

    /** 同上；wealth 是结算这一刻股市对居民花钱的影响。 */
    static Result settle(long day, Map<String, CashLedger.CashAccount> accounts, BigDecimal liquorPrice, Wealth wealth) {
        return settle(day, accounts, liquorPrice, wealth, 0.0);
    }

    /** 同上；townDeduction 是从前一天“镇上的开销”里扣掉的钱（步骤 E：有房贷的户的住房开销还给了银行，不经过镇集市）。 */
    static Result settle(long day, Map<String, CashLedger.CashAccount> accounts, BigDecimal liquorPrice, Wealth wealth, double townDeduction) {
        var cash = accounts;
        List<Transfer> out = new ArrayList<>();
        BigDecimal[] due = new BigDecimal[TownLife.PAYEES];
        java.util.Arrays.fill(due, ZERO);
        // 一、扫回
        for (Sink sink : SINKS) {
            var account = cash.get(sink.account());
            if (account == null || account.cash().signum() <= 0 || !cash.containsKey(MARKET)) continue;
            BigDecimal amount = PAYROLL.containsKey(sink.account()) ? account.cash().divide(BigDecimal.valueOf(30), 2, RoundingMode.DOWN) : account.cash();
            if (amount.signum() <= 0) continue;
            if (DIGITAL_OPS.equals(sink.account()) && cash.containsKey(OUTSIDE)) {       // 互联网生意：一部分成本是从镇外买的云资源
                BigDecimal cloud = share(amount, CLOUD_BP);
                if (cloud.signum() > 0) {
                    cash = move(cash, sink.account(), OUTSIDE, cloud);
                    out.add(new Transfer(sink.account(), OUTSIDE, cloud.toPlainString(), "云岫数智从镇外买云资源"));
                    amount = amount.subtract(cloud);
                }
            }
            cash = move(cash, sink.account(), MARKET, amount);
            out.add(new Transfer(sink.account(), MARKET, amount.toPlainString(), "公司付出去的人工、材料和服务费回到镇集市"));
            due[TownLife.HYDRO] = due[TownLife.HYDRO].add(share(amount, sink.powerBp()));
            due[TownLife.TECH] = due[TownLife.TECH].add(share(amount, sink.equipBp()));
            due[TownLife.DIGITAL] = due[TownLife.DIGITAL].add(share(amount, sink.aiBp()));
        }
        // 二、拨款：前一天居民的开销，加上镇上小生意和各公司供应方自己要买的电、设备、AI 服务
        double[] spent = TownLife.payees(day - 1), optional = TownLife.payeesOptional(day - 1);
        double wallet = walletFactor(cash, wealth);
        for (int p = 0; p < spent.length; p++) spent[p] += optional[p] * (wallet - 1);     // 花钱跟着钱包走
        spent[TownLife.AGED] *= priceFactor(liquorPrice, LIQUOR_REFERENCE);
        if (townDeduction > 0) spent[TownLife.TOWN] = Math.max(0.0, spent[TownLife.TOWN] - townDeduction);
        BigDecimal town = money(spent[TownLife.TOWN]);
        // 镇上的小生意从镇外进货
        if (cash.containsKey(OUTSIDE) && cash.containsKey(MARKET)) {
            BigDecimal imports = share(town, IMPORT_BP).min(cash.get(MARKET).cash().subtract(MARKET_FLOOR));
            if (imports.signum() > 0) {
                cash = move(cash, MARKET, OUTSIDE, imports);
                out.add(new Transfer(MARKET, OUTSIDE, imports.toPlainString(), "镇上的小生意从镇外进货"));
            }
        }
        due[TownLife.HYDRO] = due[TownLife.HYDRO].add(share(town, TOWN_POWER_BP));
        due[TownLife.TECH] = due[TownLife.TECH].add(share(town, TOWN_EQUIP_BP));
        due[TownLife.DIGITAL] = due[TownLife.DIGITAL].add(share(town, TOWN_AI_BP));
        for (Pool pool : POOLS) {
            if (pool.payee() < 0 || !cash.containsKey(pool.account()) || !cash.containsKey(MARKET)) continue;
            BigDecimal want = share(due[pool.payee()].add(money(spent[pool.payee()])), pool.shareBp());
            BigDecimal amount = want.min(cash.get(MARKET).cash().subtract(MARKET_FLOOR));
            if (amount.signum() <= 0) continue;
            cash = move(cash, MARKET, pool.account(), amount);
            out.add(new Transfer(MARKET, pool.account(), amount.toPlainString(), "居民和镇上各家生意前一天的开销，进这家公司的客户池"));
        }
        // 镇外的客商来买东西（AI 服务是在线买）：钱进各公司的客户池，同样要交了货才收得到
        if (cash.containsKey(OUTSIDE)) {
            double[] exports = TownLife.exports(day - 1);
            for (Pool pool : POOLS) {
                if (pool.payee() < 0 || !cash.containsKey(pool.account())) continue;
                BigDecimal amount = share(money(exports[pool.payee()]), pool.shareBp()).min(cash.get(OUTSIDE).cash());
                if (amount.signum() <= 0) continue;
                cash = move(cash, OUTSIDE, pool.account(), amount);
                out.add(new Transfer(OUTSIDE, pool.account(), amount.toPlainString(), "镇外的客商来买东西，钱进这家公司的客户池"));
            }
        }
        // 三、溢出
        for (Pool pool : POOLS) {
            var account = cash.get(pool.account());
            if (account == null || !cash.containsKey(pool.overflowTo())) continue;
            BigDecimal excess = account.cash().subtract(pool.cap());
            if (excess.signum() <= 0) continue;
            cash = move(cash, pool.account(), pool.overflowTo(), excess);
            out.add(new Transfer(pool.account(), pool.overflowTo(), excess.toPlainString(), MARKET.equals(pool.overflowTo())
                    ? "客户池里等不到货的钱，转去镇上的小生意" : "水电交不出的那部分电费，转给火电"));
        }
        return new Result(cash, List.copyOf(out));
    }

    /**
     * 定价对居民花的钱的影响。比参考价贵两成半以内，买的量按 -1.1 的弹性减少（花的钱几乎不变）；再贵，买的量掉得很快。
     * @param price 现在的售价 @param reference 参考价 @return 居民花在这样东西上的钱要乘的倍数
     */
    static double priceFactor(BigDecimal price, double reference) {
        if (price == null || price.signum() <= 0) return 1.0;
        double ratio = price.doubleValue() / reference;
        double units = ratio <= 1.25 ? StrictMath.pow(ratio, -1.1) : StrictMath.pow(1.25, -1.1) * StrictMath.pow(ratio / 1.25, -4.0);
        return Math.min(1.5, units * ratio);
    }

    private static BigDecimal money(double amount) { return BigDecimal.valueOf(Math.round(amount * 100.0), 2); }

    private static BigDecimal share(BigDecimal amount, int basisPoints) {
        return amount.multiply(BigDecimal.valueOf(basisPoints)).divide(BigDecimal.valueOf(10_000), 2, RoundingMode.HALF_DOWN);
    }

    private static Map<String, CashLedger.CashAccount> move(Map<String, CashLedger.CashAccount> cash, String from, String to, BigDecimal amount) {
        var result = CashLedger.computeTransfer(cash, cash.get(from).ownerId(), from, to, amount);
        if (!result.accepted()) throw new IllegalStateException("镇集市结算转账失败：" + from + " → " + to + " " + result.reason());
        return result.accounts();
    }
}
