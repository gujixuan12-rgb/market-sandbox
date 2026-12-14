package edu.cufe.auction.world;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** 十家公司居民市场的期初权威登记；两种户数共用同一资金和股本总量。 */
public final class HouseholdMarketOpening {
    static final String WALLET_SOURCE = "EXP居民期初生活现金，证券权限由户主自愿开通";
    private static final long HOUSEHOLD_CASH_CENTS = 120_000_000L;
    /** 均衡开局的家庭部门现金总额：与家庭持股市值同一量级，市场上才有买方。 */
    private static final long BALANCED_CASH_CENTS = 360_000_000L;
    private static final long ISSUED = 100_000;
    private static final long HOUSEHOLD_LOTS = 500;
    private static final long LOT_SIZE = 100;
    private static final List<String> EXISTING = List.of("investor", "nina", "omar", "sam", "bea", "alice",
            "bob", "carol", "dave", "resource-director-5", "hydro-director-2", "mfgtech-d2");
    private static final List<String> NAMES = List.of("顾行远", "叶初宁", "江子言", "何承安", "乔闻笙", "林知微",
            "周明远", "许清衡", "陆行舟", "苏乐成", "顾景山", "江知遥");
    private static final List<String> SURNAMES = List.of("沈", "周", "陈", "林", "顾", "黄", "何", "赵", "叶", "苏", "徐");
    private static final List<String> GIVEN_NAMES = List.of("嘉宁", "知衡", "望舒", "亦安", "向晴", "远航", "明珂", "锦川");
    private HouseholdMarketOpening() {}

    /** @param index 从一开始的户号 @return 已登记自然人及同名财产主体标识 */
    public static String personId(int index) {
        checkIndex(index);
        return index <= EXISTING.size() ? EXISTING.get(index - 1) : String.format(Locale.ROOT, "household-%03d", index);
    }

    /** @param index 从一开始的户号 @return 人物在世界名册上的姓名 */
    public static String displayName(int index) {
        checkIndex(index);
        if (index <= NAMES.size()) return NAMES.get(index - 1);
        int offset = index - NAMES.size() - 1;
        return SURNAMES.get(offset % SURNAMES.size()) + GIVEN_NAMES.get(offset / SURNAMES.size());
    }

    /** @param person 世界中的人物标识 @param count 该档家庭数 @return 户号，非该档居民为零 */
    public static int indexOf(String person, int count) {
        int known = EXISTING.indexOf(person == null ? "" : person) + 1;
        if (known > 0) return known <= count ? known : 0;
        if (person == null || person.length() != 13 || !person.startsWith("household-")) return 0;
        int index;
        try { index = Integer.parseInt(person.substring(10)); }
        catch (NumberFormatException invalid) { return 0; }
        return index > EXISTING.size() && index <= count && index <= 100 && personId(index).equals(person) ? index : 0;
    }

    /** @param index 从一开始的户号 @return 该户收支与证券结算的唯一现金账户 */
    public static String accountId(int index) {
        checkIndex(index);
        return switch (index) {
            case 1 -> "INV";
            case 2 -> "HOUSE-NINA";
            case 3 -> "HOUSE-OMAR";
            default -> String.format(Locale.ROOT, "HOUSEHOLD-%03d", index);
        };
    }

    private static void checkIndex(int index) {
        if (index < 1 || index > 100) throw new IllegalArgumentException("家庭编号必须在1至100之间");
    }

    /**
     * 登记家庭和社区合作社，以实验期初资产替换三户、基金原有的现金及十家原股权分配。
     * @param count 家庭数 @param accounts 同一世界将要启用的期初现金账户
     * @param original 已登记十家公司的原产权结构 @return 新世界完整产权及股本登记
     */
    public static OpeningRegistry register(int count, List<CashLedger.OpeningAccount> accounts, OpeningRegistry original) {
        return register(count, accounts, original, false);
    }

    /**
     * 同上；均衡开局按家底类型分配现金和持股，旧开局保持原分配不变。
     * @param count 家庭数 @param accounts 同一世界将要启用的期初现金账户
     * @param original 已登记十家公司的原产权结构 @param balanced 是否采用均衡家底（仅支持一百户）
     * @return 新世界完整产权及股本登记
     */
    public static OpeningRegistry register(int count, List<CashLedger.OpeningAccount> accounts, OpeningRegistry original,
                                           boolean balanced) {
        if ((count != 30 && count != 100) || original.securities().size() != 10)
            throw new IllegalArgumentException("开局需要十家发行人与30户或100户家庭");
        if (balanced && count != 100) throw new IllegalArgumentException("均衡家底开局只支持100户");
        var parties = new ArrayList<>(original.parties());
        var owners = new ArrayList<>(original.owners());
        accounts.removeIf(a -> List.of("INV", "HOUSE-NINA", "HOUSE-OMAR", "ACC-FUND").contains(a.accountId()));
        accounts.add(new CashLedger.OpeningAccount("ACC-FUND", "fund-a", new BigDecimal("300000.00"), "EXP基金产品期初现金"));
        parties.add(new OpeningRegistry.Party("resident-services", OpeningRegistry.PartyKind.ORGANIZATION, "社区居民服务合作社"));
        owners.add(new OpeningRegistry.PropertyOwner("resident-services", OpeningRegistry.OwnerKind.ORGANIZATION, "resident-services"));
        accounts.add(new CashLedger.OpeningAccount("RESIDENT-SERVICES", "resident-services", new BigDecimal("300000.00"),
                "EXP社区服务合作社期初经营周转金"));

        long[] cashCents = balanced ? balancedCashCents(count) : householdCashCents(count);
        for (int i = 1; i <= count; i++) {
            String person = personId(i);
            parties.removeIf(p -> p.partyId().equals(person));
            parties.add(new OpeningRegistry.Party(person, OpeningRegistry.PartyKind.PERSON, displayName(i)));
            if (owners.stream().noneMatch(o -> o.ownerId().equals(person)))
                owners.add(new OpeningRegistry.PropertyOwner(person, OpeningRegistry.OwnerKind.PERSON, person));
            accounts.add(new CashLedger.OpeningAccount(accountId(i), person, BigDecimal.valueOf(cashCents[i-1], 2),
                    i % 10 == 0 ? WALLET_SOURCE : "EXP家庭部门分配的期初证券及生活现金"));
        }

        var securities = new ArrayList<OpeningRegistry.Security>();
        var allocations = new ArrayList<OpeningRegistry.ShareAllocation>();
        int stock = 0;
        for (var s : original.securities()) {
            securities.add(new OpeningRegistry.Security(s.symbol(), s.issuerOrganizationId(), ISSUED,
                    s.initialReferencePrice(), s.unquotedAllocationCost()));
            var previous = original.allocations().stream().filter(a -> s.symbol().equals(a.symbol())).toList();
            var fund = previous.stream().filter(a -> "ACC-FUND".equals(a.accountId())).findFirst().orElseThrow();
            var issuer = previous.stream().filter(a -> !List.of("INV", "HOUSE-NINA", "HOUSE-OMAR", "ACC-FUND")
                    .contains(a.accountId())).toList();
            if (issuer.size() != 1) throw new IllegalArgumentException("该证券的创始股或库存股来源不唯一：" + s.symbol());
            var source = issuer.get(0);
            allocations.add(new OpeningRegistry.ShareAllocation(source.accountId(), s.symbol(), 40_000,
                    source.costPrice(), source.classification()));
            allocations.add(new OpeningRegistry.ShareAllocation(fund.accountId(), s.symbol(), 10_000,
                    fund.costPrice(), fund.classification()));
            List<Integer> holders = new ArrayList<>();
            long weightSum = 0;
            for (int i = 1; i <= count; i++) {
                int slot = Math.floorMod(stock - i, 10);
                boolean holds = balanced ? balancedHolds(i, slot)
                        : i % 10 != 0 && (slot == 0 || slot == 2 || slot == 3 || slot == 5 || slot == 7);
                if (holds) {
                    holders.add(i);
                    weightSum += balanced ? balancedHoldingWeight(i) : 1;
                }
            }
            long assignedLots = 0, weight = 0;
            for (int holder : holders) {
                // 按累计权重截取到整手，五百手恰好分完；旧开局每户权重相同，结果与原算法一致。
                weight += balanced ? balancedHoldingWeight(holder) : 1;
                long throughLots = HOUSEHOLD_LOTS * weight / weightSum;
                if (throughLots > assignedLots)
                    allocations.add(new OpeningRegistry.ShareAllocation(accountId(holder), s.symbol(),
                            (throughLots - assignedLots) * LOT_SIZE, fund.costPrice(), OpeningRegistry.ShareClass.FLOAT));
                assignedLots = throughLots;
            }
            stock++;
        }
        return new OpeningRegistry(parties, owners, securities, allocations);
    }

    private static long[] householdCashCents(int count) {
        long[] cash = new long[count];
        long remainder = HOUSEHOLD_CASH_CENTS;
        int weightSum = 0;
        for (int i = 1; i <= count; i++) {
            // 每十户两户有既有持仓但活期分别只覆盖约两天和一天的基本费用。
            int days = switch (i % 10) { case 3 -> 2; case 7 -> 1; default -> 0; };
            if (days > 0) {
                cash[i-1] = HouseholdLife.essentialBill(count,i).movePointRight(2).longValueExact() * days / 7;
                remainder -= cash[i-1];
            } else weightSum += cashWeight(i);
        }
        int weight = 0;
        for (int i = 1; i <= count; i++) {
            if (cash[i-1] != 0) continue;
            long through = remainder * (weight + cashWeight(i)) / weightSum;
            cash[i-1] = through - remainder * weight / weightSum;
            weight += cashWeight(i);
        }
        return cash;
    }

    private static int cashWeight(int index) { return 2 + ((index - 1) % 5); }

    /**
     * 均衡开局的家底类型，按户号尾数固定：
     * 0 未开户的储蓄户、1 已开户但没买股票的储蓄户、2 均衡户（三只股票）、3 重仓户（六只股票）、4 手紧户（两只股票、现金少）。
     * @param index 从一开始的户号 @return 类型编号
     */
    public static int balancedKind(int index) {
        checkIndex(index);
        return switch (index % 10) {
            case 0 -> 0;
            case 4, 8 -> 1;
            case 2, 5, 9 -> 2;
            case 1, 6 -> 3;
            default -> 4;
        };
    }

    private static boolean balancedHolds(int index, int slot) {
        return switch (balancedKind(index)) {
            case 3 -> slot <= 5;
            case 2 -> slot <= 2;
            case 4 -> slot <= 1;
            default -> false;
        };
    }

    private static int balancedHoldingWeight(int index) {
        return switch (balancedKind(index)) { case 3 -> 3; case 2 -> 2; default -> 1; };
    }

    /** 每户先留够若干周的基本生活费，余下的部门现金按类型和户号权重分配；所有户恰好分完总额。 */
    private static long[] balancedCashCents(int count) {
        long[] cash = new long[count];
        long remainder = BALANCED_CASH_CENTS, weightSum = 0;
        for (int i = 1; i <= count; i++) {
            int weeks = switch (balancedKind(i)) { case 3 -> 8; case 4 -> 4; default -> 12; };
            cash[i-1] = HouseholdLife.essentialBill(count, i).movePointRight(2).longValueExact() * weeks;
            remainder -= cash[i-1];
            weightSum += balancedCashWeight(i);
        }
        if (remainder < 0) throw new IllegalStateException("均衡开局的部门现金不足以覆盖各户的基本储备");
        long weight = 0, given = 0;
        for (int i = 1; i <= count; i++) {
            weight += balancedCashWeight(i);
            long through = remainder * weight / weightSum;
            cash[i-1] += through - given;
            given = through;
        }
        return cash;
    }

    /** @param count 家庭数 @return 均衡开局各户的期初现金（分），供规则层起算 */
    static long[] openingCashCents(int count) { return balancedCashCents(count); }

    private static int balancedCashWeight(int index) {
        int kind = switch (balancedKind(index)) { case 0, 1 -> 12; case 2 -> 6; case 3 -> 4; default -> 1; };
        return kind * (3 + Math.floorMod(index / 10 * 3 + index, 5));
    }
}
