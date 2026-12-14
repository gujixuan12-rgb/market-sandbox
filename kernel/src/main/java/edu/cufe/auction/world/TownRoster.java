package edu.cufe.auction.world;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 小镇开局的名册：一个人只做一份工作。
 *
 * <p>旧开局里，基金四个人同时是银行和工程公司的董事，七位经理人选的本职是记者或编辑，两位编辑还兼着应急机构的负责人。
 * 小镇开局为这些岗位新增专职人物：银行和工程公司各有自己的五位董事和一位经理人选，媒体补八位记者编辑，两个应急机构各有负责人。
 * 原来兼职的人只保留一份工作：基金四人只管基金，各公司的经理人选专职待任。</p>
 *
 * <p>董事和经理人选在开局时各持有本公司 1% 的股份（共 6%），这部分来自基金原来的持股：基金在每家公司的持股从 10% 降到 4%，
 * 换成等值的现金。</p>
 */
public final class TownRoster {
    private TownRoster() { }

    /** 新增的自然人。 @param id 人物标识 @param name 姓名 @param post 这个人唯一的岗位 */
    public record Person(String id, String name, String post) { }

    /** 银行与工程公司的组织标识。 */
    public static final String BANK = "north", ENGINEERING = "eng-a";
    /** 银行的五位专职董事（第一位是主席）和经理人选。 */
    public static final List<String> BANK_DIRECTORS = List.of("bank-director-1", "bank-director-2", "bank-director-3",
            "bank-director-4", "bank-director-5");
    public static final String BANK_MANAGER = "bank-manager";
    /** 工程公司的五位专职董事（第一位是主席）和经理人选。 */
    public static final List<String> ENGINEERING_DIRECTORS = List.of("eng-director-1", "eng-director-2", "eng-director-3",
            "eng-director-4", "eng-director-5");
    public static final String ENGINEERING_MANAGER = "eng-manager";
    /** 两个应急机构的负责人。 */
    public static final String RESCUE_CHIEF = "rescue-chief", RESOLUTION_CHIEF = "resolution-chief";

    /** 全部新增人物。 */
    public static final List<Person> PEOPLE = List.of(
            new Person("bank-director-1", "岳崇明", "澜衡银行董事会主席"),
            new Person("bank-director-2", "柏之恒", "澜衡银行董事"),
            new Person("bank-director-3", "邓思齐", "澜衡银行董事"),
            new Person("bank-director-4", "莫怀瑾", "澜衡银行董事"),
            new Person("bank-director-5", "谭书昀", "澜衡银行董事"),
            new Person(BANK_MANAGER, "裴照临", "澜衡银行经理人选"),
            new Person("eng-director-1", "石筑安", "栖构工程董事会主席"),
            new Person("eng-director-2", "鲁承栋", "栖构工程董事"),
            new Person("eng-director-3", "葛青岚", "栖构工程董事"),
            new Person("eng-director-4", "向以桥", "栖构工程董事"),
            new Person("eng-director-5", "阮知行", "栖构工程董事"),
            new Person(ENGINEERING_MANAGER, "庞立衡", "栖构工程经理人选"),
            new Person("markets-editor", "闵言初", "证券编辑部编辑"),
            new Person("vertical-reporter", "霍明澈", "行业价格资讯记者"),
            new Person("vertical-editor", "邹叙白", "行业价格资讯编辑"),
            new Person("local-reporter", "田青禾", "区域商业报记者"),
            new Person("local-editor", "龚述之", "区域商业报编辑"),
            new Person("crossborder-reporter", "白渡川", "跨市场编辑部记者"),
            new Person("crossborder-editor", "司南乔", "跨市场编辑部编辑"),
            new Person("independent-reporter", "戚小满", "独立作者工作室记者"),
            new Person(RESCUE_CHIEF, "关止戈", "应急融资出资机构总经理"),
            new Person(RESOLUTION_CHIEF, "尹守正", "银行处置办公室总经理"));

    /** 各编辑部里换成新人的岗位：{记者, 编辑}，空表示沿用原来的人。 */
    private static final Map<String, String[]> DESK_POSTS = Map.of(
            "markets-desk", new String[]{null, "markets-editor"},
            "vertical-desk", new String[]{"vertical-reporter", "vertical-editor"},
            "local-desk", new String[]{"local-reporter", "local-editor"},
            "cross-border-desk", new String[]{"crossborder-reporter", "crossborder-editor"},
            "independent-desk", new String[]{"independent-reporter", null});

    /** 十家公司的经理人选：都专职待任，不再兼媒体岗位。 */
    private static final Map<String, String> MANAGERS = managers();

    /** 每只股票开局各持 1% 的六个人：五位董事和一位经理人选。键是证券代码。 */
    public static final Map<String, List<String>> INSIDERS = insiders();
    /** 每人开局持有本公司的股数，以及没有家庭账户的人开局的个人现金。 */
    public static final long INSIDER_SHARES = 1_000;
    private static final BigDecimal INSIDER_CASH = new BigDecimal("10000.00");
    /** 基金在每家公司的开局持股和它的开局现金。 */
    public static final long FUND_SHARES = 4_000;
    private static final BigDecimal FUND_CASH = new BigDecimal("900000.00");
    static final String INSIDER_SOURCE = "EXP董事和经理人选的期初个人证券账户";

    private static Map<String, String> managers() {
        var map = new LinkedHashMap<String, String>();
        map.put("AGED", "aged-manager"); map.put("BNK1", BANK_MANAGER); map.put("CUFE-A", ENGINEERING_MANAGER);
        map.put("DIGITAL", "digital-manager"); map.put("HY1", "hydro-manager"); map.put("MS1", "mfgstruct-mgr");
        map.put("MT1", "mfgtech-mgr"); map.put("MV1", "mfgversa-mgr"); map.put("PH1", "kate"); map.put("RESOURCE", "resource-manager");
        return java.util.Collections.unmodifiableMap(map);
    }

    private static Map<String, List<String>> insiders() {
        var boards = new LinkedHashMap<String, List<String>>();
        boards.put("AGED", numbered("aged-company-director-")); boards.put("BNK1", BANK_DIRECTORS);
        boards.put("CUFE-A", ENGINEERING_DIRECTORS); boards.put("DIGITAL", numbered("digital-company-director-"));
        boards.put("HY1", numbered("hydro-director-")); boards.put("MS1", numbered("mfgstruct-d"));
        boards.put("MT1", numbered("mfgtech-d")); boards.put("MV1", numbered("mfgversa-d"));
        boards.put("PH1", List.of("frank", "grace", "heidi", "ivan", "judy")); boards.put("RESOURCE", numbered("resource-director-"));
        var all = new LinkedHashMap<String, List<String>>();
        boards.forEach((symbol, directors) -> {
            var six = new ArrayList<>(directors); six.add(MANAGERS.get(symbol));
            all.put(symbol, List.copyOf(six));
        });
        return java.util.Collections.unmodifiableMap(all);
    }

    private static List<String> numbered(String prefix) {
        var list = new ArrayList<String>();
        for (int i = 1; i <= 5; i++) list.add(prefix + i);
        return List.copyOf(list);
    }

    /** 经理人选提交给董事会的履历。小镇开局里，十位人选都是本公司现任的中层（部门主任），由董事会从内部提拔。 @param name 姓名 @param experience 做过什么 @param strengths 擅长什么 @param weakness 本人承认的短处 */
    public record Resume(String name, String experience, String strengths, String weakness) { }

    private static final Map<String, Resume> RESUMES = resumes();

    private static Map<String, Resume> resumes() {
        var map = new LinkedHashMap<String, Resume>();
        map.put("aged-manager", new Resume("陈酌言", "在岚醴酒业做了十五年，从制曲工做到生产部主任，现在管基酒勾调、熟成库和发货。", "熟悉熟成周期、库存和渠道铺货的节奏。", "没有管过整家公司的账，对融资不熟。"));
        map.put(BANK_MANAGER, new Resume("裴照临", "在澜衡银行做了十二年信贷，现任信贷部主任，经手过小企业流动资金贷款和不良贷款处置。", "看得懂企业的现金流和还款来源，重视拨备。", "偏谨慎，审批慢，拓展新客户不积极。"));
        map.put(ENGINEERING_MANAGER, new Resume("庞立衡", "土建施工出身，在栖构工程带过三个厂房和道路项目，从开工带到竣工验收，现任项目部主任。", "熟悉分期施工、验收和催收工程款。", "不擅长压价投标，对合同条款的谈判经验少。"));
        map.put("digital-manager", new Resume("许云开", "在云岫数智做了八年，现任交付部主任，带过多个项目的试点上线和客户验收。", "懂得把试点做扎实再推广，交付按期。", "销售经验少，不擅长找新客户。"));
        map.put("hydro-manager", new Resume("江澜清", "在清峦水电的电站干了十年，值长出身，现任运行部主任，管来水调度、机组检修和电费结算。", "熟悉水库调度和检修时机，知道什么时候该发电、什么时候该蓄水。", "没有做过电站以外的经营。"));
        map.put("mfgstruct-mgr", new Resume("沈储安", "在衡储能源做了七年排产和供应商管理，现任生产计划部主任。", "熟悉物料到货、排产和客户认证的流程。", "资金安排的经验少。"));
        map.put("mfgtech-mgr", new Resume("顾光远", "澄曜光联的工艺工程师出身，当了三年车间主任，带过新一代产品的认证送样。", "懂工艺和良率，新产品导入有经验。", "不擅长和客户谈价格。"));
        map.put("mfgversa-mgr", new Resume("林晶禾", "在砺晶新材做了九年销售，现任销售部主任，签过长单，也催过拖欠的货款。", "熟悉合同、交付和回款。", "生产现场的经验少。"));
        map.put("kate", new Resume("苏以宁", "药学背景，在循证医药做了十年项目管理，现任项目部主任，管研发各阶段的进度和外包合同。", "对研发各阶段的花费和周期有数，不轻易许诺结果。", "没有把一个药做到上市的经历。"));
        map.put("resource-manager", new Resume("秦砺川", "在朔川资源的矿上干了十八年，从采掘队长做到生产部主任，兼管坑口电厂的发电计划。", "熟悉开采、转运和发电的衔接，抓产量有办法。", "重产量，对账期和现金不够敏感。"));
        return java.util.Collections.unmodifiableMap(map);
    }

    /** @param person 人物标识 @return 这位经理人选的履历；不是经理人选为空 */
    public static Resume resume(String person) { return RESUMES.get(person); }

    /** 同上；镇内循环开局里两家公司换了生意，人选的履历跟着换。 */
    public static Resume resume(String person, boolean loop) {
        if (loop && "mfgversa-mgr".equals(person))
            return new Resume("林晶禾", "在循证医药做了九年销售，现任销售部主任，跑过镇上所有的药店和诊所，签过长单，也催过拖欠的货款。", "熟悉药店的进货节奏、合同、交付和回款。", "生产现场和新药送审的经验少。");
        if (loop && "mfgtech-mgr".equals(person))
            return new Resume("顾光远", "澄曜光联的工艺工程师出身，当了三年车间主任，带过新一代设备的认证送样。", "懂工艺和良率，新产品导入有经验。", "不擅长和客户谈价格。");
        return RESUMES.get(person);
    }

    /** @return 全部新增人物的标识 */
    public static List<String> ids() { return PEOPLE.stream().map(Person::id).toList(); }

    /** @param person 人物标识 @return 新增人物的岗位说明，不是新增人物为空 */
    public static String postOf(String person) {
        for (var p : PEOPLE) if (p.id().equals(person)) return p.post();
        return null;
    }

    /** @param person 人物标识 @return 是否是某家公司专职待任的经理人选 */
    public static boolean managerCandidate(String person) { return MANAGERS.containsValue(person); }

    /** @param desk 编辑部 @param original 旧开局里的记者 @return 小镇开局里这家编辑部的记者 */
    public static String journalist(String desk, String original) {
        var posts = DESK_POSTS.get(desk);
        return posts == null || posts[0] == null ? original : posts[0];
    }

    /** @param desk 编辑部 @param original 旧开局里的编辑 @return 小镇开局里这家编辑部的编辑 */
    public static String editor(String desk, String original) {
        var posts = DESK_POSTS.get(desk);
        return posts == null || posts[1] == null ? original : posts[1];
    }

    /** 在开局登记里加上新增的自然人。 */
    public static OpeningRegistry register(OpeningRegistry registry) {
        var parties = new ArrayList<>(registry.parties());
        for (var person : PEOPLE) parties.add(new OpeningRegistry.Party(person.id(), OpeningRegistry.PartyKind.PERSON, person.name()));
        return new OpeningRegistry(parties, registry.owners(), registry.securities(), registry.allocations());
    }

    /** @return 银行五席章程：席位标识沿用原来的 n1–n5，主席是第一位专职董事 */
    public static BoardModel.Charter bankCharter() {
        var seats = new ArrayList<BoardModel.Seat>();
        for (int i = 0; i < 5; i++) seats.add(new BoardModel.Seat("n" + (i + 1), BANK_DIRECTORS.get(i)));
        return new BoardModel.Charter(BANK, seats, "n1", BoardModel.QUORUM);
    }

    /** @param base 原工程配置 @return 工程公司的董事会换成专职董事，席位标识和其余内容不变 */
    public static EngineeringRun.Config engineering(EngineeringRun.Config base) {
        var companies = base.companies().stream().map(c -> {
            if (!ENGINEERING.equals(c.companyPartyId())) return c;
            var old = c.charter().seats();
            var seats = new ArrayList<BoardModel.Seat>();
            for (int i = 0; i < old.size(); i++) seats.add(new BoardModel.Seat(old.get(i).seatId(), ENGINEERING_DIRECTORS.get(i)));
            return new EngineeringRun.CompanySpec(c.companyPartyId(), c.companyOwnerId(), c.companyAccountId(), c.customerAccountId(),
                    c.supplierAccountId(), c.opsAccountId(), c.unitMillis(), c.laborBp(),
                    new BoardModel.Charter(c.charter().companyPartyId(), seats, old.get(0).seatId(), c.charter().quorum()),
                    c.contracts(), c.customerPool(), c.templateSource());
        }).toList();
        return new EngineeringRun.Config(base.paramSource(), companies, base.customerEvents(), base.customerMandate());
    }

    /**
     * 镇内循环开局：栖构工程除了原有的两份合同，开局就备好 24 份修房和装修的活（J01–J24），居民修房装修的钱进它的客户池，
     * 接得了多少、做得完多少看它自己。修房的活一份 8 个工日（3200 元），装修的活分三段各 12 个工日（14400 元）。
     * @param base 原工程配置 @return 多了这些活的配置
     */
    public static EngineeringRun.Config engineeringJobs(EngineeringRun.Config base) {
        var companies = base.companies().stream().map(c -> {
            if (!ENGINEERING.equals(c.companyPartyId())) return c;
            var contracts = new ArrayList<>(c.contracts());
            for (int i = 1; i <= 24; i++)
                contracts.add(new EngineeringRun.ContractPlan(String.format(java.util.Locale.ROOT, "J%02d", i), new BigDecimal("400.00"),
                        new BigDecimal("260.0000"), 1000, 1000, 30, 60, i % 3 == 0 ? List.of(12L, 12L, 12L) : List.of(8L)));
            return new EngineeringRun.CompanySpec(c.companyPartyId(), c.companyOwnerId(), c.companyAccountId(), c.customerAccountId(),
                    c.supplierAccountId(), c.opsAccountId(), c.unitMillis(), c.laborBp(), c.charter(), contracts, c.customerPool(), c.templateSource());
        }).toList();
        return new EngineeringRun.Config(base.paramSource(), companies, base.customerEvents(), base.customerMandate());
    }

    /** @param person 董事或经理人选 @return 这个人开局持股所在的现金账户：有家庭的用家庭账户，其余用本人的个人证券账户 */
    public static String accountOf(String person) {
        int household = HouseholdMarketOpening.indexOf(person, 100);
        return household > 0 ? HouseholdMarketOpening.accountId(household) : "PERSON-SEC-" + person;
    }

    /** @return 开局另开个人证券账户的董事和经理人选（不含已有家庭账户的三位） */
    public static List<String> accountHolders() {
        var list = new ArrayList<String>();
        for (var six : INSIDERS.values()) for (String person : six)
            if (HouseholdMarketOpening.indexOf(person, 100) == 0) list.add(person);
        return List.copyOf(list);
    }

    /**
     * 在居民开局登记之后调整持股：基金每家 10% 降到 4%、现金补到 90 万；每家的五位董事和经理人选各持 1%。
     * @param accounts 同一世界将要启用的期初现金账户（就地增改） @param registry 居民开局之后的完整登记
     * @return 调整后的登记
     */
    public static OpeningRegistry allocate(List<CashLedger.OpeningAccount> accounts, OpeningRegistry registry) {
        var owners = new ArrayList<>(registry.owners());
        for (int i = 0; i < accounts.size(); i++) {
            var a = accounts.get(i);
            if ("ACC-FUND".equals(a.accountId())) accounts.set(i, new CashLedger.OpeningAccount(a.accountId(), a.ownerId(), FUND_CASH, a.source()));
            // 第十户是资源公司的董事，开局就持有本公司股份，所以他的家庭账户开局即是证券账户。
            else if (HouseholdMarketOpening.accountId(10).equals(a.accountId()))
                accounts.set(i, new CashLedger.OpeningAccount(a.accountId(), a.ownerId(), a.cash(), "EXP家庭部门分配的期初证券及生活现金"));
        }
        for (String person : accountHolders()) {
            if (owners.stream().noneMatch(o -> o.ownerId().equals(person)))
                owners.add(new OpeningRegistry.PropertyOwner(person, OpeningRegistry.OwnerKind.PERSON, person));
            accounts.add(new CashLedger.OpeningAccount(accountOf(person), person, INSIDER_CASH, INSIDER_SOURCE));
        }
        var allocations = new ArrayList<OpeningRegistry.ShareAllocation>();
        for (var security : registry.securities()) {
            var six = INSIDERS.get(security.symbol());
            if (six == null) throw new IllegalArgumentException("小镇名册里没有这只证券的董事和经理人选：" + security.symbol());
            BigDecimal cost = null;
            for (var a : registry.allocations()) {
                if (!a.symbol().equals(security.symbol())) continue;
                if (!"ACC-FUND".equals(a.accountId())) { allocations.add(a); continue; }
                if (a.quantity() != FUND_SHARES + six.size() * INSIDER_SHARES)
                    throw new IllegalArgumentException("基金开局持股与小镇名册的分配对不上：" + security.symbol());
                cost = a.costPrice();
                allocations.add(new OpeningRegistry.ShareAllocation(a.accountId(), a.symbol(), FUND_SHARES, a.costPrice(), a.classification()));
            }
            if (cost == null) throw new IllegalArgumentException("基金在这只证券上没有开局持股：" + security.symbol());
            for (String person : six) {
                // 已有家庭账户的董事可能本来就以居民身份持有本公司股票：并进同一笔持股，不另立一行。
                String account = accountOf(person);
                long held = 0;
                for (var it = allocations.iterator(); it.hasNext();) {
                    var a = it.next();
                    if (a.accountId().equals(account) && a.symbol().equals(security.symbol())
                            && a.classification() == OpeningRegistry.ShareClass.FLOAT) { held += a.quantity(); it.remove(); }
                }
                allocations.add(new OpeningRegistry.ShareAllocation(account, security.symbol(), held + INSIDER_SHARES, cost,
                        OpeningRegistry.ShareClass.FLOAT));
            }
        }
        return new OpeningRegistry(registry.parties(), owners, registry.securities(), allocations);
    }

    /** 核对实际章程与名册一致：每家公司的五个席位正是名册里持股的五位董事。 */
    public static void check(OpeningRegistry registry, Map<String, BoardModel.Charter> charters) {
        for (var security : registry.securities()) {
            var charter = charters.get(security.issuerOrganizationId());
            if (charter == null) continue;
            var six = INSIDERS.get(security.symbol());
            for (var seat : charter.seats())
                if (!six.subList(0, 5).contains(seat.partyId()))
                    throw new IllegalArgumentException("章程席位不在小镇名册里：" + security.issuerOrganizationId() + " " + seat.partyId());
        }
    }
}
