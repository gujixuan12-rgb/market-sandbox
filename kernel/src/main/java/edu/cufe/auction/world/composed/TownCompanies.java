package edu.cufe.auction.world.composed;

import edu.cufe.auction.world.*;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 镇内循环开局（第七版）里各家公司的经营参数。旧开局的配置一行不动，这里是另一套数值。
 *
 * <p>思路：把各家“每期最多卖多少”的上限定高，让客户池里有多少钱成为真正的需求（钱由规则层按居民的开销每天拨进池子）；
 * 产能、供应、储量留成真正要经理操心的约束。数量按规则层算一年的结果定（见 demand/需求侧_步骤A_一年试算.html）。
 * 全部数值是实验设定。</p>
 */
public final class TownCompanies {
    private static final long DAY = 86_400_000L;
    private TownCompanies() { }

    private static BigDecimal money(String value) { return new BigDecimal(value).setScale(2); }

    /**
     * 清峦水电：装机 300 千瓦，库容 50 万立方米（约够全镇用一个月），来水是原路径的两倍，购电合同每小时 72 度、到第 1080 天。
     * 秋天和春天水多，可以蓄；冬天来水只有三成，要靠蓄水，发不够的电费会溢出到火电。
     */
    public static HydroCompanyRun.Config hydro() {
        long[] flows = {1200, 360, 1800, 800, 960, 240, 1520, 640, 1440, 480, 2000, 1000};
        List<HydroModel.InflowSegment> segments = new ArrayList<>();
        for (int i = 0; i < flows.length; i++) segments.add(new HydroModel.InflowSegment(i * 90L * DAY, (i + 1) * 90L * DAY, flows[i]));
        return new HydroCompanyRun.Config(HydroIndustryConfig.COMPANY, "HY1", new HydroModel.Config(HydroIndustryConfig.COMPANY, HydroIndustryConfig.CASH, "HY-GRID", "HY-OPS",
                new HydroModel.PhysicalSpec(300, new BigDecimal("0.10"), 3000, 1000, 500_000, 150_000, 120, 0),
                new HydroModel.InflowSeries(segments),
                new HydroModel.SalesContract(72, new BigDecimal("0.40"), 1080L * DAY),
                new HydroModel.OperatingTerms(300, new BigDecimal("30000.00"), 3650)), 6 * 3_600_000L, new BigDecimal("180.00"));
    }

    /** 朔川资源的数值：每期（30 天）的量。煤卖给居民取暖，也可以烧成电卖给电网；矿的产量两头不够分。 */
    public static final long MINE_KG = 6000, GENERATOR_MWH = 30, TRANSPORT_KG = 12_000, COAL_DEMAND_KG = 12_000, GRID_DEMAND_MWH = 15,
            SEAM_A_KG = 80_000, SEAM_B_KG = 60_000, EXPANSION_KG = 3000;
    /** 朔川资源的金额。 */
    public static final String COAL_BUDGET = "40000.00", GRID_BUDGET = "12000.00", RESOURCE_FIXED = "400.00", RESOURCE_DEPRECIATION = "150.00",
            EXPANSION_CAPEX = "6000.00";

    /** 岚醴酒业：需求表排满 36 期、每期上限定高（真正的需求是终端户里的钱）；产能每期 700 件，酿好要等一期才能卖，能卖四期。 */
    public static AgedCompanyRun.Config aged() {
        var c = AgedIndustryConfig.modelConfig();
        var channel = c.channels().get(0);
        List<AgedInventoryModel.DemandQuote> demand = new ArrayList<>();
        for (long period = 0; period < 36; period++) demand.add(new AgedInventoryModel.DemandQuote(period, channel.channelId(), 3000L));
        var model = new AgedInventoryModel.Config(c.companyPartyId(), c.managerPersonId(), c.companyAccountId(), c.supplierAccountId(),
                c.conversionAccountId(), c.fixedAccountId(), c.terminalAccountId(), money("16.00"), money("8.00"), money("1500.00"),
                c.periodMillis(), 700L, 1L, 4L, c.spoilageBp(), c.prepayBp(),
                List.of(new AgedInventoryModel.ChannelSpec(channel.channelId(), channel.accountId(), 3000L, money("40.00"), money("30.00"))),
                demand, c.expLabel());
        return new AgedCompanyRun.Config(AgedIndustryConfig.COMPANY, AgedIndustryConfig.SYMBOL, model);
    }

    /** 云岫数智：单价 100、成本 45（主要是电和算力设备）；需求和预算上限定高，容量每期 300 个单位。 */
    public static DigitalCompanyRun.Config digital() {
        var c = BaselineIndustryConfig.digital();
        var m = c.model();
        var model = new DigitalServiceModel.Config(m.companyOwnerId(), m.companyAccountId(), m.opsAccountId(), m.customerId(), m.customerAccountId(),
                m.contractorId(), m.contractorAccountId(), m.capitalSponsorId(), m.capitalSponsorAccountId(),
                m.servicePricePerUnit(), money("45.00"), 2000L, money("200000.00"), 300L,
                m.pilotDurationMillis(), m.pilotCost(), m.validationDurationMillis(), m.validationCost(), m.pilotPasses(), m.validationPasses(),
                money("600.00"), m.amortizationPerPeriod(), m.approvals());
        return new DigitalCompanyRun.Config(c.companyPartyId(), c.symbol(), model, c.stageEvidence(), c.mandates(), c.evidenceAtCompletion());
    }

    /** 第八批：澄曜光联扩一条线 2.4 万元，30 天建成，每期多 30 台（原来每期 30 台）。 */
    static final CompanyOperationsRun.ExpansionOffer TECH_EXPANSION =
            new CompanyOperationsRun.ExpansionOffer(money("24000.00"), 30L * DAY, 3, 30L, false);
    /** 第八批：循证医药扩一条线 3 万元，30 天建成，每期多 260 箱（原来每期 260 箱）。 */
    static final CompanyOperationsRun.ExpansionOffer PHARMA_EXPANSION =
            new CompanyOperationsRun.ExpansionOffer(money("30000.00"), 30L * DAY, 3, 260L, false);

    /** 三家制造：澄曜光联改卖电子设备，砺晶新材的壳改成卖药的循证医药，衡储能源留在名单里但不再有固定开销（它不经营）。账户和供应商都不换。 */
    public static List<CompanyOperationsRun.Config> companies() {
        List<CompanyOperationsRun.Config> out = new ArrayList<>();
        for (var c : ComposedManufacturingThreeScenario.companies()) {
            var spec = ComposedManufacturingThreeScenario.TECH.equals(c.companyPartyId()) ? techSpec()
                    : ComposedManufacturingThreeScenario.VERSA.equals(c.companyPartyId()) ? pharmaSpec() : dormant(c.spec());
            // 第八批：两家开工的制造公司各有一个公开的扩产报价（价款、工期 30 天、分 3 期爬坡、新增每期产能），借钱扩产才有意义
            var offer = ComposedManufacturingThreeScenario.TECH.equals(c.companyPartyId()) ? TECH_EXPANSION
                    : ComposedManufacturingThreeScenario.VERSA.equals(c.companyPartyId()) ? PHARMA_EXPANSION : c.expansionOffer();
            out.add(new CompanyOperationsRun.Config(c.companyPartyId(), c.symbol(), spec, c.accounts(), offer));
        }
        return List.copyOf(out);
    }

    /**
     * 澄曜光联（电子设备）：P1 第 1 代是现款设备，第 2 代是新一代，要过认证才能卖。
     * 认证每一轮的结果开局时就定了、谁也看不到：通过的那一轮正好落在规则层“新一代上市”的那天，之前的几轮都不过。
     */
    static ManufacturingTemplateModel.TemplateSpec techSpec() {
        var products = List.of(
                new ManufacturingTemplateModel.ProductSpec("P1", 1, Map.of("MAT-A", 2L), money("140.00"), 3L * DAY, false),
                new ManufacturingTemplateModel.ProductSpec("P1", 2, Map.of("MAT-A", 2L, "MAT-B", 1L), money("160.00"), 3L * DAY, true));
        var customers = List.of(new ManufacturingTemplateModel.CustomerSpec("auto-oem", 400L, null, money("500000.00")));
        var quotes = List.of(
                new ManufacturingTemplateModel.MaterialQuote("MAT-A", "sup-metal", 0L, 0L, 3650L * DAY, money("330.00"), 600L),
                new ManufacturingTemplateModel.MaterialQuote("MAT-B", "sup-metal", 0L, 0L, 3650L * DAY, money("240.00"), 600L));
        List<ManufacturingTemplateModel.CertPlan> plans = new ArrayList<>();
        int launch = TownLife.launchDay(), rounds = Math.max(1, launch / 65);
        for (int round = 1; round <= rounds; round++)
            plans.add(new ManufacturingTemplateModel.CertPlan("auto-oem", "P1", 2, round, round == rounds, (launch - 65L * (rounds - round)) * DAY));
        return new ManufacturingTemplateModel.TemplateSpec("tech-generation", products, customers, quotes, plans, 30L, money("1200.00"),
                money("1500.00"), money("300.00"), money("3000.00"), DAY, 720L * DAY, money("0.30"), 30L * DAY);
    }

    /**
     * 循证医药（用制造模板卖药）：MAT-P 是常用药和保健品；NEW-P 是创新药，要过审批（认证）才能卖给另一批病人。
     * 审批每 60 天能出一轮结果，每一轮四成机会通过，最多五轮；结果开局时按种子定好，谁也看不到。
     */
    static ManufacturingTemplateModel.TemplateSpec pharmaSpec() {
        var products = List.of(
                new ManufacturingTemplateModel.ProductSpec("MAT-P", 1, Map.of("MAT-E", 1L), money("14.00"), 2L * DAY, false),
                new ManufacturingTemplateModel.ProductSpec("NEW-P", 1, Map.of("MAT-E", 1L, "MAT-F", 1L), money("18.00"), 3L * DAY, true));
        var customers = List.of(
                new ManufacturingTemplateModel.CustomerSpec("utility-x", 3000L, null, money("300000.00")),
                new ManufacturingTemplateModel.CustomerSpec("utility-new", 600L, null, money("60000.00"), "NEW-P"));   // 第八批：等创新药的病人只买 NEW-P
        var quotes = List.of(
                new ManufacturingTemplateModel.MaterialQuote("MAT-E", "sup-chem", 0L, 0L, 3650L * DAY, money("38.00"), 2000L),
                new ManufacturingTemplateModel.MaterialQuote("MAT-F", "sup-chem", 0L, 0L, 3650L * DAY, money("12.00"), 2000L));
        List<ManufacturingTemplateModel.CertPlan> plans = new ArrayList<>();
        for (int round = 1; round <= 5; round++) {
            boolean pass = round == 5 || TownLife.draw("approval", "NEW-P", round) < 0.4;
            plans.add(new ManufacturingTemplateModel.CertPlan("utility-new", "NEW-P", 1, round, pass, (45L + 60L * (round - 1)) * DAY));
            if (pass) break;
        }
        return new ManufacturingTemplateModel.TemplateSpec("versa-newuse", products, customers, quotes, plans, 260L, money("120.00"),
                money("6000.00"), money("400.00"), money("5000.00"), DAY, 720L * DAY, money("0.25"), 30L * DAY);
    }

    private static ManufacturingTemplateModel.TemplateSpec dormant(ManufacturingTemplateModel.TemplateSpec s) {
        return new ManufacturingTemplateModel.TemplateSpec(s.templateId(), s.products(), s.customers(), s.quotes(), s.plans(), s.baseCapacityPerPeriod(),
                s.priceCap(), money("0.00"), money("0.00"), s.certFee(), s.certWorkMillis(), s.certValidityMillis(), s.residualRate(), s.badDebtGraceMillis());
    }

    /** 镇内循环开局里几家公司对外的样子：澄曜光联卖电子设备，砺晶新材的壳改叫循证医药、卖药；原来只做研发的那家和衡储能源停用。 */
    public static PrototypeCompanies.Company identity(String companyId) {
        var base = PrototypeCompanies.find(companyId);
        if (base == null) return null;
        return switch (companyId) {
            case "mfg-tech" -> new PrototypeCompanies.Company(companyId, "澄曜光联", "电脑、手机和家用电子设备，兼做售后维修；同时在研发新一代芯片和设备",
                    "元件采购、生产、签约、交付和回款。P1 第 1 代是现在在卖的设备；第 2 代是用上新一代芯片的设备，要先过客户认证才能卖。"
                            + "买家（编号 auto-oem）是镇上的电器行，背后是全镇居民换设备、修设备的钱、各家公司买办公和算力设备的钱，还有镇外客商的订单",
                    "居民的设备用旧了、坏了才换，手头宽裕的人会提前换，所以每个月能卖多少并不固定；电器行账上的钱是居民实际花出来的，花完了要等下一批。"
                            + "新一代的认证不一定一次通过，每送一轮都要认证费；产能有限，交付不等于现金到账",
                    base.prototype(), base.stockCode(), base.source());
            case "mfg-versa" -> new PrototypeCompanies.Company(companyId, "循证医药", "常用药、保健品和减肥药的生产销售；同时有一个创新药在等审批",
                    "原料采购、生产、签约、交付和回款。MAT-P 是常用药和保健品（按箱计），买家（编号 utility-x）是镇上的药店和诊所；"
                            + "NEW-P 是创新药，要过审批（在系统里叫认证）才能卖，买家（编号 utility-new）是等这个药的病人。镇外的客商也来进货",
                    "药店和诊所账上的钱是居民实际花出来的：平时平稳，流感一来买药的人成倍增加，产能和库存跟不上就卖不到；减肥药跟着风潮走。"
                            + "创新药的审批不一定一次通过，每送审一轮都要花钱，过不过谁也不知道；没过之前，等这个药的病人的钱赚不到",
                    base.prototype(), base.stockCode(), base.source());
            case "pharma" -> new PrototypeCompanies.Company(companyId, "循证研究所（已停止经营）", "原来只做药物研发的机构，本开局里不经营、股票不上市",
                    "没有经营活动", "本开局里它的股票不能买卖；镇上卖药的上市公司是循证医药（代码 MV1）", base.prototype(), base.stockCode(), base.source());
            case "mfg-struct" -> new PrototypeCompanies.Company(companyId, "衡储能源（已停止经营）", "本开局里不经营、股票不上市",
                    "没有经营活动", "本开局里它的股票不能买卖", base.prototype(), base.stockCode(), base.source());
            case "hydro" -> new PrototypeCompanies.Company(companyId, base.name(), "水库调度与水力发电，全镇居民和各家生意的电都从这里买",
                    "来水、库容、放水、机组可用率、购电合同与检修。电网（编号 HY-GRID）账上的钱是全镇实际交的电费",
                    "水量守恒，检修占用机组。秋天和春天水多，冬天来水只有平时的三成，而冬天正是用电高峰；发不够的电，电费会转给朔川资源的火电。"
                            + "电网账上的钱最多留两周的电费，不及时发电、收款，钱就流走了", base.prototype(), base.stockCode(), base.source());
            case "resources" -> new PrototypeCompanies.Company(companyId, base.name(), "煤矿开采，煤卖给居民取暖，也可以烧成电卖给电网",
                    "开采、外售、内部物料转运、发电、收款、扩产和爬坡。取暖的煤只在冷天有人买，越冷买得越多；电网只在水电发不够的时候才有钱买火电",
                    "矿的产量、运力和机组都有限，冬天取暖和发电两头抢煤；煤层储量有限。客户账上的钱是居民实际花出来的",
                    base.prototype(), base.stockCode(), base.source());
            case "aged-company" -> new PrototypeCompanies.Company(companyId, base.name(), base.business(),
                    base.mechanism() + "。终端（编号 aged-terminal）账上的钱是全镇居民实际买酒的钱，加上镇外客商订的酒：平时平稳，中秋、年节前是平时的几倍，办喜事、过寿也会多买",
                    "酒酿好要等一期（30 天）才能卖，原料还要提前一期订，所以节前两个月就得备货；备多了压钱、过期报废，备少了断货。"
                            + "每期期末结算一次终端卖出的量；定价比 40 元贵得越多，居民买得越少", base.prototype(), base.stockCode(), base.source());
            case "digital-company" -> new PrototypeCompanies.Company(companyId, base.name(), "AI 服务：居民按月订阅，镇上各家公司和小生意也买；互联网生意不受小镇的限制，镇外的客户也在线买",
                    base.mechanism() + "。客户（编号 digital-customer）账上的钱是居民的订阅费、各家生意买服务的钱，加上镇外客户在线下的订单（互联网生意，镇外这一块比别家都大）",
                    base.boundary() + "。居民订不订看身边订的人多不多，热度过了会退订；镇外的订单跟着外面的景气走，景气好坏镇上看得到。"
                            + "服务容量有限，接不住的订单赚不到。服务成本主要是电、算力设备和从镇外买的云资源", base.prototype(), base.stockCode(), base.source());
            case "eng-a" -> new PrototypeCompanies.Company(companyId, base.name(), "修房、装修和工程交付：全镇居民修漏水、修屋顶、装修房子都找它",
                    base.mechanism() + "。除了原有的两份合同（A1、A2），开局备好了 24 份修房和装修的活（J01 到 J24）：修房的活一份 8 个工日、3200 元；"
                            + "装修的活分三段、各 12 个工日、共 14400 元。业主（账户 ENG-A-CUS）手里的钱是全镇居民实际花在修房装修上的钱",
                    base.boundary() + "。居民家里漏水、屋顶被风雨打坏是随机的，装修要看各家的存款，所以业主手里的钱时多时少；"
                            + "每份活要先读过机会说明才能签，开工要先垫人工，验收、开票以后 30 天才回款，还要留一成质保金", base.prototype(), base.stockCode(), base.source());
            default -> null;
        };
    }

    /** 本开局里不上市的两只股票：居民、基金、董事和经理人选手里的都收回到各自的发起人账户，发行总量不变。 */
    public static OpeningRegistry withdrawDormantShares(OpeningRegistry registry) {
        Map<String, String> founders = Map.of("MS1", "MFG-STRUCT-FOUNDER-SEC", "PH1", ComposedPharmaScenario.PHARMA_SEC);
        List<OpeningRegistry.ShareAllocation> kept = new ArrayList<>();
        Map<String, OpeningRegistry.ShareAllocation> founderRows = new java.util.TreeMap<>();
        Map<String, Long> totals = new java.util.TreeMap<>();
        for (var a : registry.allocations()) {
            String founder = founders.get(a.symbol());
            if (founder == null) { kept.add(a); continue; }
            totals.merge(a.symbol(), a.quantity(), Long::sum);
            if (founder.equals(a.accountId())) founderRows.put(a.symbol(), a);
        }
        for (var entry : founders.entrySet()) {
            var row = founderRows.get(entry.getKey());
            if (row == null) throw new IllegalStateException("找不到发起人持股：" + entry.getKey());
            kept.add(new OpeningRegistry.ShareAllocation(row.accountId(), row.symbol(), totals.get(entry.getKey()), row.costPrice(), row.classification()));
        }
        return new OpeningRegistry(registry.parties(), registry.owners(), registry.securities(), kept);
    }

    /** 申请认证之前经理要先读的两份公开说明：新一代设备的客户认证、创新药的审批。 */
    public static void publishCertificationNotes(WorldRuntime world) throws Exception {
        long at = world.snapshot().timeMillis() + 1L;
        world.schedulePublishDocument("opening-cert-tech", "opening-cert-tech-task", at, "cert:auto-oem:P1:2", edu.cufe.auction.web.WorldWebScenario.INVESTOR,
                InformationModel.Audience.publicAudience(), "澄曜光联：新一代设备的客户认证说明",
                "澄曜光联 P1 第 2 代（用上新一代芯片的设备）要先过客户（auto-oem，镇上的电器行）的认证才能签约和交付。"
                        + "每送一轮认证要付一次认证费，结果要等客户那边测完才出来，不一定一次通过；没通过可以再送下一轮。认证通过后长期有效。"
                        + "经理申请认证前须读完本说明。",
                "开局公开说明", 60_000L, List.of());
        world.schedulePublishDocument("opening-cert-pharma", "opening-cert-pharma-task", at, "cert:utility-new:NEW-P:1", edu.cufe.auction.web.WorldWebScenario.INVESTOR,
                InformationModel.Audience.publicAudience(), "循证医药：创新药的审批说明",
                "循证医药的 NEW-P（创新药）要先过审批才能卖给等这个药的病人（utility-new）。在系统里审批叫“认证”。"
                        + "每送审一轮要付一次费用，结果最早在送审后的下一个审批窗口出来，不一定通过；没通过可以再送下一轮。审批通过后长期有效。"
                        + "经理申请送审前须读完本说明。",
                "开局公开说明", 60_000L, List.of());
    }

    /** 各公司开局的经营现金：按新的生意规模给两个月左右的周转。账户和属主不变，只换金额。 */
    private static final Map<String, String> OPENING_CASH = Map.ofEntries(
            Map.entry("MFG-TECH-CASH", "60000.00"), Map.entry("MFG-VERSA-CASH", "50000.00"), Map.entry("aged-company-cash", "40000.00"),
            Map.entry("HY-CASH", "20000.00"), Map.entry("RES-CASH", "30000.00"), Map.entry("aged-terminal-cash", "30000.00"), Map.entry("HY-GRID", "12000.00"),
            // 电器行和药店开局手里的钱：约一个月的进货款，第一张合同不至于只签得下几件
            Map.entry("EXT-CUST-AUTO", "30000.00"), Map.entry("EXT-CUST-UTIL", "25000.00"),
            // 买取暖煤的居民和买火电的电网，开局手里没有钱：9 月不冷、水电也够，朔川资源只有等天冷了、水电不够了才有生意
            Map.entry("RES-COAL-CUSTOMER", "0.00"), Map.entry("RES-GRID", "0.00"),
            // 栖构工程：开工要先垫人工，给它多一点周转
            Map.entry("ENG-A", "15000.00"),
            // 第八批：澜衡银行的准备金（= 实收资本，开局自动推导）从 3000 提到 20 万，才放得出像样的贷款
            Map.entry("RSV-NORTH", "200000.00"));

    /** 第九批（分红）：六家可分红公司开局的经营现金（元）。云岫数智的经营现金沿用原开局值。 */
    private static final Map<String, String> DIVIDEND_OPENING_CASH = Map.of(
            "HY-CASH", "20000.00", "MFG-TECH-CASH", "60000.00", "MFG-VERSA-CASH", "50000.00",
            "aged-company-cash", "40000.00", "RES-CASH", "30000.00", "digital-company-cash", "20000.00");

    /**
     * 第九批（分红）：董事会授权分红后，公司经营现金户至少要留下的钱 = 开局经营现金的一半。
     * @param cashAccountId 公司经营现金户 @return 下限；不是六家可分红公司的现金户时为 null
     */
    public static BigDecimal dividendCashFloor(String cashAccountId) {
        String opening = DIVIDEND_OPENING_CASH.get(cashAccountId);
        return opening == null ? null : money(opening).divide(BigDecimal.valueOf(2)).setScale(2, java.math.RoundingMode.HALF_EVEN);
    }

    /** @param accounts 原开局现金清单 @return 换了几家公司经营现金的清单 */
    public static List<CashLedger.OpeningAccount> openings(List<CashLedger.OpeningAccount> accounts) {
        List<CashLedger.OpeningAccount> out = new ArrayList<>();
        for (var a : accounts) {
            String cash = OPENING_CASH.get(a.accountId());
            out.add(cash == null ? a : new CashLedger.OpeningAccount(a.accountId(), a.ownerId(), money(cash), a.source()));
        }
        return out;
    }
}
