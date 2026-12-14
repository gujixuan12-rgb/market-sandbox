package edu.cufe.auction.world;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.util.List;
import java.util.Set;

/** 两种家庭开局的工作、生活合同和本人可择付的服务报价。金额按模拟元计。 */
final class HouseholdLife {
    static final String PAY = "household.pay";
    static final String SERVICES = "RESIDENT-SERVICES";
    static final String OPERATOR = "resident-services";
    static final long DAY = 86_400_000L;
    private static final long HOUR = 3_600_000L;
    private static final long WEEK = 7 * DAY;
    private static final long MONTH = 30 * DAY;
    private static final long INSURANCE_PERIOD = 28 * DAY;
    private static final String PREFIX = "resident-life:";
    private record Job(String name, String household, String goal, int wageWeight, int costWeight,
                       int reserveWeeks, int investmentMonths, String riskPreference) {}
    private static final List<Job> JOBS = List.of(
            new Job("设备维护员","与伴侣共同照料旧居","分段维修旧房",13,11,8,24,"修缮可能提前，先留应急款；长期余款可接受价格波动，关心企业经营现金。"),
            new Job("社区护理员","租住住房并照料长辈","换租押金与首期租金",9,12,12,6,"家人照护和搬家要用活钱，临近用款时难以承担亏损。"),
            new Job("课程助教","独立居住并在职进修","进修学费和教材",8,7,6,18,"保留学费，余款承受适度波动，关注已有资产是否过度集中。"),
            new Job("配送员","承担两代人的日常交通","更换通勤工具",8,10,8,12,"通勤工具停用会影响家庭收入，看重在需要时能否及时取款。"),
            new Job("照明技师","抚养一名在校儿童","孩子的兴趣课",12,12,10,36,"孩子的近期费用优先，长期积蓄可承受暂时下跌，重视长期盈利。"),
            new Job("制图员","与伴侣共同偿付生活开支","家用设备检修",14,9,4,48,"有两人分担预算，对闲置余款的波动容忍度较高，也关心长期经营风险。"),
            new Job("采购文员","与亲属合住","探亲旅行",10,8,4,24,"出行日期可以协商，能承受适度波动，愿意比较不同行业的经营情况。"),
            new Job("社区餐饮厨师","独立经营家庭预算","添置厨具",10,9,6,12,"添置厨具要能按期付款，倾向经营和价格容易理解的资产。"));
    /** 全职个人投资者的投资风格：只是人物履历，买卖仍由本人逐次决定。 */
    private record Style(String name, String habit, String attitude) {}
    private static final List<Style> STYLES = List.of(
            new Style("做市价差","像做市的人那样在买卖两边同时报价：以最近成交价为中心（还没有成交就以参考价为中心），在下方几分钱挂买单、上方几分钱挂卖单，一边成交了就到对面补一张，靠来回的价差吃饭。盘口空着的时候，往往是他先把价报出来。","每只股票和现金都留有余地，单笔一两百股到几百股；价格往一边走的时候把报价跟着挪，不死扛。"),
            new Style("趋势跟随","看成交和价格的方向做，也看谁在抬价、谁在压价：觉得要往上走就直接按卖一价买进，觉得不对就直接按买一价卖掉，手快，不为几分钱排队；不猜顶也不猜底。","愿意追价，也愿意止损；一笔不大，错了就走。"),
            new Style("价值掂量","给每家公司估一个自己认的价钱，资料读得越多估得越细：卖一价明显低于它就直接买进，买一价明显高于它、手里又有这只股票就直接卖出，差不多的价不做。","肯等，不怕短期波动；最怕买了自己没读懂的公司。"),
            new Style("逆向接盘","和人群反着做：平时就在参考价下方隔几档挂好买单等人砸、在上方挂好卖单等人追；别人急着卖、价格跌得多了就分批接，涨得急了就分批卖给追高的人。","能承受一时的浮亏，分批进出，不一次押满。"),
            new Style("消息驱动","盯媒体稿件、广场帖子和公司公告，一有新消息就先判断对哪家公司是好是坏，抢在别人前面动，动手时直接按对手价成交；没有新消息的日子，也会按自己对公司的印象做几笔。","动作快，判断错了也认得快。"),
            new Style("分散调仓","把钱大致摊在多只股票上，隔一阵看一次：哪只占得多了、自己又觉得偏贵，就卖掉一些；哪只占得少了、自己又觉得偏便宜，就补一些。图省事，调仓时一般直接按对手价（买一、卖一）成交，对手那边空着才挂单等。","不求一把赚多，求稳；任何一只股票都不想占到自己总资产的三成以上。"));
    private HouseholdLife() {}

    /** @param enabled 本档是否增设全职个人投资者 @param n 户号，非居民为零 @return 该户是否以证券投资为业（均衡开局的重仓户，且不是另有岗位的既有人物） */
    static boolean investor(boolean enabled, int n) {
        return enabled && n != 0 && HouseholdMarketOpening.personId(n).startsWith("household-")
                && HouseholdMarketOpening.balancedKind(n) == 3;
    }

    private static Style style(int n) { return STYLES.get(n / 5 % STYLES.size()); }

    /** 十家公司的证券代码，顺序固定；只用于生成投资者的初步印象。 */
    private static final List<String> VIEW_SYMBOLS = List.of("AGED","BNK1","CUFE-A","DIGITAL","HY1","MS1","MT1","MV1","PH1","RESOURCE");

    /** 某位投资者开局时对第 k 只股票的初步印象：正数觉得偏便宜、负数觉得偏贵（相对开局参考价的百分比），零为没有明确看法。
     *  按户号和股票序号固定散开，使同一只股票上既有看多也有看空的人。 */
    private static int viewOf(int n, int k) {
        int h = (int) Math.floorMod((n * 31L + k * 17L) * 2654435761L >> 9, 6L);
        return switch (h) { case 0 -> 8; case 1 -> 4; case 4 -> -4; case 5 -> -8; default -> 0; };
    }

    // ---- 小镇开局：一人一职。普通居民里三十位是上市公司的普通员工（每家三位），其余做和上市公司无关的工作。 ----
    private static final List<String> COMPANY_NAMES = List.of("岚醴酒业","澜衡银行","栖构工程","云岫数智","清峦水电","衡储能源","澄曜光联","砺晶新材","循证医药","朔川资源");
    private static final String[][] COMPANY_POSTS = {
            {"酿造车间工人","酒库保管员","销售内勤"}, {"柜员","信贷资料员","大堂引导员"}, {"施工员","材料员","测量员"},
            {"客服专员","运维值班员","测试员"}, {"运行值班员","线路巡检员","抄表员"}, {"装配工","质检员","仓管员"},
            {"贴片操作工","调试技术员","包装工"}, {"配料工","窑炉操作工","化验员"}, {"实验室助理","资料管理员","洁净区保洁员"},
            {"采掘工","运输司机","安全员"}};
    private static final List<String> TOWN_JOBS = List.of("小学教师","社区医生","护士","杂货店店主","出租车司机","代账会计","理发师",
            "快递员","餐馆厨师","裁缝","木工","电工","菜市场摊主","幼儿园老师","退休工人","图书管理员","公交司机","家政服务员","药店店员","修车师傅","邮递员");
    private static final long MAJOR_PERIOD = 60 * DAY;

    /** 小镇开局里一位居民的职业。employer 为空表示这份工作和镇上的上市公司无关。 */
    record Post(String name, String employer, String symbol) {}

    /** @param n 户号 @return 小镇开局里这一户户主的职业；前十二户是另有岗位的既有人物 */
    static Post townPost(int n) {
        String named = switch (n) { case 1 -> "证券编辑部记者"; case 2 -> "资讯终端记者"; case 3 -> "资讯终端编辑"; default -> n <= 12 ? occupation(n) : null; };
        if (named != null) return new Post(named, null, null);
        if (investor(true, n)) return new Post("全职个人投资者", null, null);
        int k = 0; // 在普通居民（第十三户起、不是全职投资者）里的序号
        for (int i = 13; i < n; i++) if (!investor(true, i)) k++;
        int cycle = k / 12, slot = k % 12;
        if (slot < 5) {
            int e = cycle * 5 + slot, company = e % 10;
            return new Post(COMPANY_POSTS[company][e / 10 % 3], COMPANY_NAMES.get(company), VIEW_SYMBOLS.get(company));
        }
        return new Post(TOWN_JOBS.get((cycle * 7 + slot - 5) % TOWN_JOBS.size()), null, null);
    }

    private static final String[] PHARMA_POSTS = {"制剂车间工人","药品质检员","药库保管员"};

    /**
     * 镇内循环开局里的职业：上市公司留八家。原来在衡储能源和只做研发的那家医药公司上班的人改做镇上的工作；
     * 砺晶新材那个壳改成卖药的循证医药，岗位也跟着换。
     * @param n 户号 @param loop 是否镇内循环开局 @return 这一户户主的职业
     */
    static Post townPost(int n, boolean loop) {
        Post post = townPost(n);
        if (!loop || post.employer() == null) return post;
        int k = 0;
        for (int i = 13; i < n; i++) if (!investor(true, i)) k++;
        int e = k / 12 * 5 + k % 12, company = e % 10;
        if (company == 5 || company == 8) return new Post(TOWN_JOBS.get((e * 3 + 11) % TOWN_JOBS.size()), null, null);
        if (company == 7) return new Post(PHARMA_POSTS[e / 10 % 3], "循证医药", VIEW_SYMBOLS.get(7));
        return post;
    }

    // 小镇开局的大额开销：每户每 60 天一笔，金额是三到六周的基本生活费，到期自动扣付，付不出记欠款待补。
    private static long majorDue(int n, long cycle) { return cycle * MAJOR_PERIOD + (14 + n * 13L % 42) * DAY + 12 * HOUR + n * 1000L - 500; }
    private static String majorId(int n, long cycle) { return PREFIX + n + ":major:" + cycle; }
    private static BigDecimal majorCost(int count, int n) { return essentialBill(count, n).multiply(BigDecimal.valueOf(3 + n * 7 % 4)); }

    record Bill(String id, String description, BigDecimal amount, long expiresAt) {}
    record Obligation(String id, String purpose, String owner, String from, String to,
                      BigDecimal amount, long due) {}

    static int number(int count, String person) {
        return count==0 ? 0 : HouseholdMarketOpening.indexOf(person,count);
    }

    private static Job job(int number) { return JOBS.get((number-1) % JOBS.size()); }

    private static String occupation(int n) {
        return switch (n) {
            case 4 -> "调查记者";
            case 5 -> "调查编辑";
            case 6 -> "基金研究员";
            case 7 -> "基金投资经理";
            case 8 -> "基金风控";
            case 9 -> "基金交易员";
            case 10 -> "资源公司董事";
            case 11 -> "水电公司董事";
            case 12 -> "制造业公司董事";
            default -> job(n).name();
        };
    }

    // 按累计权重截取到分，所有家庭恰好分完同一部门每周预算。
    private static BigDecimal share(int count, int number, boolean income) {
        long total=0, before=0;
        for (int i=1; i<=count; i++) {
            int weight=income ? job(i).wageWeight() : job(i).costWeight();
            if (i<number) before+=weight;
            total+=weight;
        }
        int own=income ? job(number).wageWeight() : job(number).costWeight();
        long cents=income ? 6_800_000L : 6_300_000L;
        return BigDecimal.valueOf((before+own)*cents/total-before*cents/total,2);
    }

    static BigDecimal essentialBill(int count, int number) { return share(count,number,false); }

    /** @param count 家庭数 @param number 户号 @return 原开局里这一户的周薪（规则层在它上面乘工资倍数） */
    static BigDecimal weeklyWage(int count, int number) { return share(count,number,true); }

    private static long offset(int n, boolean income) {
        return (income ? (n+2)%7 : (n+4)%7)*DAY + (income ? 8 : 17)*HOUR + n*1000L;
    }

    static Obligation nextObligation(int count, long after, long through, Set<String> used) {
        return nextObligation(count, after, through, used, false);
    }

    /** 同上；town 为真时全职投资者没有周薪，每户另有按期到来的大额开销。 */
    static Obligation nextObligation(int count, long after, long through, Set<String> used, boolean town) {
        return nextObligation(count, after, through, used, town, false);
    }

    /** 同上；loop 为真时周薪和周账单都取规则层按天算出的数，不再另设大额开销和抢修（它们已经在账单里）。 */
    static Obligation nextObligation(int count, long after, long through, Set<String> used, boolean town, boolean loop) {
        return nextObligation(count, after, through, used, town, loop, null);
    }

    /** 同上；给了账户表时，工资跟着镇集市账上的钱走，账单里可买可不买的部分跟着这一户账上的钱走。 */
    static Obligation nextObligation(int count, long after, long through, Set<String> used, boolean town, boolean loop,
                                     java.util.Map<String, CashLedger.CashAccount> accounts) {
        return nextObligation(count, after, through, used, town, loop, accounts, null);
    }

    /** 同上；给了 wealth 时，账单里可买可不买的部分还跟着这一户的持股和全镇的股价走（只在真的有账单到期时才去算）。 */
    static Obligation nextObligation(int count, long after, long through, Set<String> used, boolean town, boolean loop,
                                     java.util.Map<String, CashLedger.CashAccount> accounts,
                                     java.util.function.Supplier<TownLoop.Wealth> wealth) {
        return nextObligation(count, after, through, used, town, loop, accounts, wealth, false);
    }

    /** 同上；mortgages 为真（步骤 E 新开局）时，有房贷的户周账单里不再含住房一类（月供每 30 天直接还银行）。 */
    static Obligation nextObligation(int count, long after, long through, Set<String> used, boolean town, boolean loop,
                                     java.util.Map<String, CashLedger.CashAccount> accounts,
                                     java.util.function.Supplier<TownLoop.Wealth> wealth, boolean mortgages) {
        if (count==0 || through<=after) return null;
        // 所有例行扣付都在每日两个短窗口内，普通行情帧不用遍历家庭。
        long day=after/DAY;
        if (day==through/DAY && (through%DAY<8*HOUR || after%DAY>=17*HOUR+count*1000L
                || (after%DAY>=8*HOUR+count*1000L && through%DAY<12*HOUR)
                || (after%DAY>=12*HOUR+count*1000L && through%DAY<17*HOUR))) return null;
        long week=after/WEEK;
        long first=Long.MAX_VALUE;
        int selected=0;
        boolean salary=false;
        boolean emergency=false;
        long majorCycle=-1;
        for (int n=1; n<=count; n++) {
            for (int kind=0; kind<2; kind++) {
                boolean income=kind==0;
                if (town && income && investor(true,n)) continue;
                long due=week*WEEK+offset(n,income);
                if (due<=after) due+=WEEK;
                String id=contractId(n,income,due/WEEK);
                if (due<=through && due<first && !used.contains(id)) {
                    first=due;
                    selected=n;
                    salary=income;
                    emergency=false;
                    majorCycle=-1;
                }
            }
            if (town && !loop) {
                long cycle=after/MAJOR_PERIOD;
                if (majorDue(n,cycle)<=after) cycle++;
                long majorAt=majorDue(n,cycle);
                if (majorAt<first && majorAt<=through && !used.contains(majorId(n,cycle))) {
                    first=majorAt;
                    selected=n;
                    salary=false;
                    emergency=false;
                    majorCycle=cycle;
                }
            }
            // 每28日轮到少数自担维修责任的家庭。房东承担维修费用的出租住宅不向居民收取抢修款。
            if (loop || n % 4 == 2) continue;
            long period=after/INSURANCE_PERIOD;
            period+=Math.floorMod(-(period+n),7);
            long incidentAt=period*INSURANCE_PERIOD+((n*11L+Math.max(0,n/28-1))%28)*DAY+12*HOUR+n*1000L;
            if (incidentAt<=after) incidentAt+=7*INSURANCE_PERIOD;
            if (incidentAt<first && incidentAt<=through && !used.contains(incidentId(n,incidentAt))) {
                first=incidentAt;
                selected=n;
                salary=false;
                emergency=true;
                majorCycle=-1;
            }
        }
        if (selected==0) return null;
        String person=HouseholdMarketOpening.personId(selected);
        String account=HouseholdMarketOpening.accountId(selected);
        if (emergency)
            return new Obligation(incidentId(selected,first),"家庭管道突发漏水：已签授权紧急抢修自付额",
                    person,account,SERVICES,repairCost(selected),first);
        if (majorCycle>=0)
            return new Obligation(majorId(selected,majorCycle),"家庭大额开销："+job(selected).goal(),
                    person,account,SERVICES,majorCost(count,selected),first);
        if (loop)
            return new Obligation(contractId(selected,salary,first/WEEK), salary ? "本周工资" : "本周家庭开销账单（按这一周家里实际的开销算）",
                    salary ? OPERATOR : person, salary ? SERVICES : account, salary ? account : SERVICES,
                    BigDecimal.valueOf(salary ? Math.max(1, Math.round(TownLife.wageCents(selected,first/DAY) * wageFactor(accounts,selected,first/DAY)))
                            : TownLife.billCents(selected,first/DAY,walletFactor(accounts,selected,wealth),mortgages && TownMortgages.has(selected)),2),first);
        return new Obligation(contractId(selected,salary,first/WEEK), salary ? "家庭成员社区服务劳动合同周薪" : "已签伙食与居家服务周账单",
                salary ? OPERATOR : person, salary ? SERVICES : account, salary ? account : SERVICES,
                share(count,selected,salary),first);
    }

    private static String contractId(int n,boolean income,long week) {
        return PREFIX+n+(income ? ":wage:" : ":living:")+week;
    }

    private static String incidentId(int n,long at) { return PREFIX+n+":emergency:"+at/INSURANCE_PERIOD; }

    private static BigDecimal repairCost(int n) {
        boolean oldPipes=n%3==1;
        // EXP服务合同列价：出勤120元、配件480/720元、每工时90元，旧管网需5小时，其余3小时。
        return BigDecimal.valueOf(120+(oldPipes ? 720+5*90 : 480+3*90)).setScale(2);
    }

    static Bill offer(int count, int number, long now) {
        if (number<=0) return null;
        long cycle=now/MONTH;
        if (number==3 && cycle==0) return null; // 上述原住民第45日复核进修。
        long opened=(cycle*30+(number==1 ? 10 : number==2 ? 0 : number==3 ? 14 : (number*7)%21))*DAY;
        long expires=opened+(number==2 ? 3 : 8)*DAY;
        if (now<opened || now>=expires) return null;
        BigDecimal fee;
        if (number==1) fee=new BigDecimal("4400.00");
        else if (number==2) fee=new BigDecimal("3400.00");
        else if (number==3) fee=new BigDecimal("1200.00");
        else fee=share(count,number,false).multiply(BigDecimal.valueOf(2));
        return new Bill(PREFIX+number+":service:"+cycle,job(number).goal(),fee,expires);
    }

    static boolean paidOrApplying(Bill bill,List<WorldRuntime.Notice> delivered, Set<String> used) {
        if (bill==null) return false;
        // 发起到投递占用同一报价，失败回执释放，成功只购买一次。
        String key=bill.id()+":try:";
        int failed=0;
        for (var notice:delivered) if (notice.taskId().startsWith(key)) {
            if (notice.accepted()) return true;
            failed++;
        }
        return used.contains(key+failed);
    }

    private static Bill arrears(int n, WorldRuntime.Notice notice) {
        String prefix=PREFIX+n+":";
        if (notice.accepted() || !(notice.taskId().startsWith(prefix+"living:") || notice.taskId().startsWith(prefix+"emergency:")
                || notice.taskId().startsWith(prefix+"major:"))) return null;
        return new Bill(PREFIX+n+":service:arrears-"+notice.taskId().substring(prefix.length()),
                (notice.taskId().startsWith(prefix+"major:") ? "补付到期未付的家庭大额开销 " : "补付到期未付的生活或应急检修账单 ")+notice.taskId(),
                notice.amount(),Long.MAX_VALUE);
    }

    static Bill availableOffer(int count,int n,long now,List<WorldRuntime.Notice> delivered,Set<String> used) {
        return availableOffer(count,n,now,delivered,used,false);
    }

    /** 同上；小镇开局里家庭目标是按期必付的大额开销，没有可选的服务报价，只剩欠款待补。 */
    static Bill availableOffer(int count,int n,long now,List<WorldRuntime.Notice> delivered,Set<String> used,boolean town) {
        if (n==0) return null;
        for (var receipt:delivered) {
            var due=arrears(n,receipt);
            if (due!=null && !paidOrApplying(due,delivered,used)) return due;
        }
        var planned=town ? null : offer(count,n,now);
        return paidOrApplying(planned,delivered,used) ? null : planned;
    }

    static Bill observedOffer(int count,int n,long at,String ref,List<WorldRuntime.Notice> delivered) {
        return observedOffer(count,n,at,ref,delivered,false);
    }

    static Bill observedOffer(int count,int n,long at,String ref,List<WorldRuntime.Notice> delivered,boolean town) {
        if (n==0 || ref==null) return null;
        for (var receipt:delivered) {
            if (receipt.deliveredAtMillis()>at) continue;
            var bill=arrears(n,receipt);
            if (bill!=null && ref.equals(bill.id())) return bill;
        }
        return town ? null : offer(count,n,at);
    }

    static String nextPaymentTask(Bill bill,List<WorldRuntime.Notice> delivered) {
        long failed=delivered.stream().filter(n->!n.accepted() && n.taskId().startsWith(bill.id()+":try:")).count();
        return bill.id()+":try:"+failed;
    }

    static void describe(ObjectNode root,int count,int n,long now,List<WorldRuntime.Notice> delivered,
                         Set<String> used,BigDecimal available) {
        describe(root,count,n,now,delivered,used,available,false);
    }

    static void describe(ObjectNode root,int count,int n,long now,List<WorldRuntime.Notice> delivered,
                         Set<String> used,BigDecimal available,boolean investors) {
        describe(root,count,n,now,delivered,used,available,investors,false);
    }

    /** 同上；town 为真时写明本人的职业和雇主、全职投资者没有工资、下一笔大额开销的金额和日期。 */
    static void describe(ObjectNode root,int count,int n,long now,List<WorldRuntime.Notice> delivered,
                         Set<String> used,BigDecimal available,boolean investors,boolean town) {
        describe(root,count,n,now,delivered,used,available,investors,town,false);
    }

    /** 同上；loop 为真时写明按实际开销算的周账单、家里最近的事和镇上公开的天气，不再有固定的大额开销。 */
    static void describe(ObjectNode root,int count,int n,long now,List<WorldRuntime.Notice> delivered,
                         Set<String> used,BigDecimal available,boolean investors,boolean town,boolean loop) {
        describe(root,count,n,now,delivered,used,available,investors,town,loop,null);
    }

    /** 同上；wealth 是此刻股市对居民花钱的影响，页面上的账单按它估。 */
    static void describe(ObjectNode root,int count,int n,long now,List<WorldRuntime.Notice> delivered,
                         Set<String> used,BigDecimal available,boolean investors,boolean town,boolean loop,TownLoop.Wealth wealth) {
        if (n==0) return;
        boolean investor=investor(investors,n);
        var life=root.putObject("householdLife");
        var objectives=root.at("/deliberation/objectives");
        if (objectives instanceof com.fasterxml.jackson.databind.node.ArrayNode list) {
            list.addObject().put("id","household:"+HouseholdMarketOpening.personId(n))
                    .put("purpose",(investor ? (town ? "以证券投资为业，家里没有工资，靠投资收益养家；" : "以证券投资为业，") : "")+"照顾家庭日常收支并安排"+job(n).goal())
                    .put("source","本人家庭的有效劳动与日常服务合同")
                    .put("tradeoff","可保留现金、先承担其他职责或另选时机办理，资金实际到账后才可支付。");
        }
        life.put("source","EXP新档家庭履历与合同").put("person",HouseholdMarketOpening.personId(n))
                .put("occupation",investor ? "全职个人投资者" : occupation(n)).put("household",job(n).household()).put("goal",job(n).goal())
                .put("householdLabor","家庭成员按开局已签合约为社区提供"+job(n).name()+"服务，向家庭账户收取周薪。")
                .put("employerAndServiceProvider",OPERATOR).put("ownWithdrawable",available.toPlainString())
                .put("weeklyPay",share(count,n,true).toPlainString()).put("weeklyEssentialBill",share(count,n,false).toPlainString())
                .put("essentialCashShortfall",share(count,n,false).subtract(available).max(new BigDecimal("0.00")).toPlainString())
                .put("nextPayrollAt",nextDue(n,true,now)).put("nextEssentialBillAt",nextDue(n,false,now))
                .put("dwelling",n%4==2 ? "租住房屋，管道维修由房东承担" :
                        n%3==1 ? "自住旧管网住房，住户负担维修" : "家庭住宅，住户承担户内管道维修")
                .put("emergencyContract",n%4==2 ? "房东承担户内管道紧急抢修款。" :
                        "授权社区服务方发生漏水时抢修。出勤120元，旧管网配件720元加5工时、普通配件480元加3工时，每工时90元。到期可缺款待补。")
                .put("choices","周薪与已签生活费用到期双边结算。可保留现金、询问或接劳务、自愿办理可选服务，也可等待。");
        if (town) {
            var post=townPost(n,loop);
            life.put("occupation",post.employer()==null ? post.name() : post.employer()+" "+post.name())
                    .put("choices","周薪和已签生活费用到期自动结算，大额开销到期自动扣付。账上的钱不够时记欠款，可日后补付。可保留现金，也可等待。");
            if (investor) {
                life.put("weeklyPay","0.00").put("nextPayrollAt",-1)
                        .put("householdLabor","本人不另有工作，家里没有工资收入。每周的生活费和到期的大额开销，都要从账户里的钱和投资收益里出。")
                        .put("choices","已签生活费用到期自动结算。账上的钱不够时会记欠款，要靠卖出持仓或赚到的钱补上。");
            } else if (post.employer()!=null) {
                life.put("employer",post.employer()).put("employerSymbol",post.symbol())
                        .put("householdLabor","本人在"+post.employer()+"做"+post.name()+"，是普通员工：不参与公司决策，也看不到公司没有公开的账目。周薪由镇上的劳务结算账户代发。");
            } else if (n>12) {
                life.put("householdLabor","本人做"+post.name()+"，这份工作和镇上的十家上市公司没有关系。周薪由镇上的劳务结算账户代发。");
            }
            long cycle=now/MAJOR_PERIOD;
            if (majorDue(n,cycle)<=now || used.contains(majorId(n,cycle))) cycle++;
            long dueAt=majorDue(n,cycle);
            if (loop) describeLoop(life,n,now,investor,available,wealth == null ? TownLoop.Wealth.NONE : wealth);
            else life.putObject("upcomingExpense").put("purpose",job(n).goal()).put("amount",majorCost(count,n).toPlainString())
                    .put("dueAt",dueAt).put("daysLeft",(dueAt-now)/DAY)
                    .put("cashShortfall",majorCost(count,n).subtract(available).max(new BigDecimal("0.00")).toPlainString())
                    .put("treatment","到期从家庭账户自动扣付。账上的钱不够就整笔记为欠款，之后可用 household.pay 补付；欠款不会自己消失。");
        }
        var family = job(n);
        life.putObject("savingsPlan").put("basicReserveWeeks",family.reserveWeeks())
                .put("targetCashReserve",essentialBill(count,n).multiply(BigDecimal.valueOf(family.reserveWeeks())).toPlainString())
                .put("investmentHorizonMonths",family.investmentMonths()).put("riskPreference",investor ? style(n).attitude() : family.riskPreference())
                .put("basis","本人希望保留的基本生活费和闲余资金可接受的投资期限，实际可提现余额见 ownWithdrawable。");
        if (investor) {
            var profile=life.putObject("investorProfile").put("style",style(n).name()).put("habit",style(n).habit())
                    .put("schedule",town ? "本人不另有工作，工作日开市时段都在看盘；家里没有工资，生活费靠投资。"
                            : "本人不另有工作，工作日开市时段都在看盘；家庭的周薪来自家庭成员的服务合同。");
            var views=profile.putArray("views");
            for (int k=0;k<VIEW_SYMBOLS.size();k++) {
                int v=loop && RunManifest.TOWN_DORMANT_SYMBOLS.contains(VIEW_SYMBOLS.get(k)) ? 0 : viewOf(n,k);
                if (v!=0) views.addObject().put("symbol",VIEW_SYMBOLS.get(k)).put("impression",v>0 ? "觉得偏便宜" : "觉得偏贵")
                        .put("roughWorth","比开局参考价"+(v>0 ? "高" : "低")+Math.abs(v)+"%左右");
            }
            profile.put("viewsNote","这是本人开局前凭经验形成的初步印象，不是事实；读了资料、看了行情和消息以后可以改主意。")
                    .put("source","EXP新档家庭履历");
        }
        var bill=availableOffer(count,n,now,delivered,used,town);
        if(bill!=null) {
            life.putObject("serviceOffer").put("id",bill.id()).put("purpose",bill.description())
                    .put("amount",bill.amount().toPlainString()).put("payee",SERVICES)
                    .put("cashShortfall",bill.amount().subtract(available).max(new BigDecimal("0.00")).toPlainString())
                    .put("expiresAt",bill.expiresAt()).put("ifDeferred", bill.expiresAt()==Long.MAX_VALUE
                            ? "保留本笔欠付，可日后偿还。" : "本期不扣款，服务到期未购买则失效。");
        }
        String prefix=PREFIX+n+":";
        var rows=life.putArray("recentReceipts");
        int from=delivered.size(), seen=0;
        while(from>0 && seen<5) if(delivered.get(--from).taskId().startsWith(prefix)) seen++;
        for(int i=from;i<delivered.size();i++) {
            var note=delivered.get(i);
            if(note.taskId().startsWith(prefix)) rows.addObject().put("id",note.taskId()).put("accepted",note.accepted())
                    .put("reason",note.reason()).put("from",note.fromId()).put("to",note.toId())
                    .put("amount",note.amount().toPlainString()).put("at",note.deliveredAtMillis())
                    .put("purpose",note.taskId().contains(":service:") ? "本人选择办理的服务或补款" :
                            note.taskId().contains(":emergency:") ? "突发漏水抢修自付额" :
                            note.taskId().contains(":major:") ? "家庭大额开销" :
                            note.taskId().contains(":wage:") ? "家庭成员合同周薪" : "伙食与居家服务周账单");
        }
    }

    private static double wageFactor(java.util.Map<String, CashLedger.CashAccount> accounts) {
        var market = accounts == null ? null : accounts.get(SERVICES);
        return market == null ? 1.0 : TownLife.wageFactor(market.cash());
    }

    /** 在六家上市公司上班的人，工资跟着自己公司付出去的人工费走；其余的人跟着镇集市走。 */
    private static double wageFactor(java.util.Map<String, CashLedger.CashAccount> accounts, int n, long day) {
        double own = accounts == null ? Double.NaN : TownLoop.employerFactor(townPost(n,true).employer(), accounts, day);
        return Double.isNaN(own) ? wageFactor(accounts) : own;
    }

    private static double walletFactor(java.util.Map<String, CashLedger.CashAccount> accounts, int n,
                                       java.util.function.Supplier<TownLoop.Wealth> wealth) {
        var own = accounts == null ? null : accounts.get(HouseholdMarketOpening.accountId(n));
        if (own == null) return 1.0;
        var w = wealth == null ? TownLoop.Wealth.NONE : wealth.get();
        return TownLife.spendingFactor(own.cash(), w.shiftOf(n), w.mood(), n);
    }

    /** 镇内循环开局：本人看到的是按实际开销算的周账单、家里最近的事和全镇公开的天气。 */
    private static void describeLoop(ObjectNode life,int n,long now,boolean investor,BigDecimal available,TownLoop.Wealth wealth) {
        long day=now/DAY, yesterday=day-1, lastBillDay=nextDue(n,false,now)/DAY-7;
        life.remove("emergencyContract");
        life.put("dwelling",n%4==2 ? "租住房屋，修房由房东出钱" : n%3==1 ? "自住的老房子，修房自己出钱" : "自有住房，修房自己出钱");
        life.put("choices",investor ? "每周的家庭开销账单到期自动结算。账上的钱不够时会记欠款，要靠卖出持仓或赚到的钱补上。"
                : "工资和每周的家庭开销账单到期自动结算。账上的钱不够时记欠款，可日后补付。可保留现金，也可等待。");
        if (!investor) life.put("weeklyPay",BigDecimal.valueOf(TownLife.wageCents(n,nextDue(n,true,now)/DAY),2).toPlainString())
                .put("weeklyPayNote",TownLoop.payrollLinked(townPost(n,true).employer())
                        ? "这是平常的数。本人的工资跟着公司的开工走：公司这一个月开工足、付出去的人工费多，就多拿（最多一倍六）；停产缩产就少拿（最少六成）。实际发了多少看到账回执。"
                        : "这是平常年景的数。镇上生意好、钱转得快的时候，各家的工资会跟着涨一些；生意淡的时候会降一些。实际发了多少看到账回执。");
        double wallet=TownLife.spendingFactor(available,wealth.shiftOf(n),wealth.mood(),n);
        var bill=life.putObject("weeklyBill");
        bill.put("basis","每周的账单按这一周家里实际发生的开销算，分九类：吃穿用行和教育、住房、电、取暖、电子设备、看病和保健、酒、AI 服务、修房和装修。"
                +"所以每周的数不一样：天冷了取暖多，家里有人生病药费多，设备坏了要换，都会体现在账单里。"
                +"其中可买可不买的那部分（酒、AI 服务、换新设备、保健品、一部分吃穿）跟着家里的家底走：账上的钱多了花得多些，钱紧了花得少些；"
                +"手里的股票涨了也会多花一些，跌了少花一些（拿钱买股票本身不算变穷）。镇上股票普遍涨的时候，各家都舍得花一点；普遍跌的时候都会紧一紧。")
                .put("treatment","到期从家庭账户自动扣付。账上的钱不够就整笔记为欠款，之后可用 household.pay 补付；欠款不会自己消失。");
        if (wealth.shiftOf(n)!=0.0 || wealth.mood()!=1.0) {
            double cashOnly=TownLife.spendingFactor(available,n);
            bill.putObject("stockEffect")
                    .put("stockShift",BigDecimal.valueOf(Math.round(wealth.shiftOf(n)*100.0),2).toPlainString())
                    .put("townMood",BigDecimal.valueOf(Math.round(wealth.mood()*1000.0),3).toPlainString())
                    .put("optionalSpendingChange",Math.round((wallet/cashOnly-1)*1000.0)/10.0+"%")
                    .put("note","stockShift 是家里的股票折成“相当于多了（少了）多少现金”：比开局多买的按开局参考价算回来，账面盈亏算六成。"
                            +"townMood 是全镇的心气：镇上股票普遍比开局参考价高，大家都舍得花一点（大于 1），普遍低就紧一紧（小于 1）。"
                            +"optionalSpendingChange 是这两项合起来，让家里可买可不买的开销比只看账上现金时多了（少了）多少。");
        }
        if (lastBillDay>=0) {
            BigDecimal total=itemize(bill.putObject("lastBill"),TownLife.adjusted(TownLife.billBreakdown(n,lastBillDay),wallet));
            life.put("weeklyEssentialBill",total.toPlainString())
                    .put("essentialCashShortfall",total.subtract(available).max(new BigDecimal("0.00")).toPlainString());
        }
        if (yesterday>=0 && yesterday>lastBillDay)
            itemize(bill.putObject("thisWeekSoFar"),TownLife.adjusted(TownLife.breakdown(n,lastBillDay+1,yesterday),wallet));
        var events=life.putArray("recentEvents");
        if (yesterday>=0) for (var event:TownLife.events(n,Math.max(0,day-14),yesterday))
            events.addObject().put("date",TownLife.dateLabel(event.day())).put("what",event.text());
        var town=life.putObject("townBulletin");
        int wave=TownLife.wave(day);
        town.put("date",TownLife.dateLabel(day)).put("temperature",Math.round(TownLife.temperature(day))+" 度"+(wave<0 ? "，寒潮" : wave>0 ? "，热浪" : ""))
                .put("fluNotice",new String[]{"没有流感通报","提示：镇上有零星流感","流行：得流感的人在变多","高发：流感正在高发"}[TownLife.fluLevel(day)]);
        if (TownLife.storm(day)) town.put("weather","今天有大风大雨或大雪");
        String festival=TownLife.festivalOn(day), ahead=TownLife.festivalAhead(day);
        if (festival!=null) town.put("festival","今天是"+festival);
        else if (ahead!=null) town.put("festival",ahead);
        long outside=Math.round((TownLife.outsideIndex(day)-1)*100);
        town.put("outsideOrders",outside>=5 ? "镇外的生意比平常景气，外地客商来得多（多"+outside+"%）" : outside<=-5 ? "镇外的生意比平常冷清，外地客商来得少（少"+(-outside)+"%）" : "镇外的生意和平常差不多");
        town.put("source","镇上公开的消息：日期、气温、流感通报、节庆和镇外生意的景气，全镇都看得到。");
    }

    private static BigDecimal itemize(ObjectNode target,double[] byCategory) {
        long total=0;
        var items=target.putArray("items");
        for (int c=0;c<byCategory.length;c++) {
            long cents=Math.round(byCategory[c]*100.0);
            if (cents<=0) continue;
            total+=cents;
            items.addObject().put("category",TownLife.categoryName(c)).put("amount",BigDecimal.valueOf(cents,2).toPlainString());
        }
        target.put("total",BigDecimal.valueOf(total,2).toPlainString());
        return BigDecimal.valueOf(total,2);
    }

    private static long nextDue(int n,boolean income,long now) {
        long due=now/WEEK*WEEK+offset(n,income);
        return due>now ? due : due+WEEK;
    }

    static boolean matches(JsonNode args,Bill offer,JsonNode input) {
        return args.isObject() && args.size()==1 && offer!=null && offer.id().equals(args.path("offerId").textValue())
                && offer.id().equals(input.at("/engineering/householdLife/serviceOffer/id").textValue());
    }
}
