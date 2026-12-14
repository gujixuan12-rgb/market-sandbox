package edu.cufe.auction.world;

// 步骤E新增
import java.util.EnumSet;
import java.util.Set;

/** 步骤 E 新开局：基金从业人员（基金四岗在任者）的个人账户只能卖出原有持股、不能买入；买入只能通过基金账户的正式流程。 */
public final class FundStaffTrading {
    /** 委托回执里的拒绝原因。 */
    public static final String REASON = "FUND_STAFF_PERSONAL_TRADING_BANNED";
    /** 页面上的规则说明。 */
    public static final String RULE = "基金从业人员个人账户只能卖出原有持股，不能买入；要买只能通过基金账户（研究 → 投资经理定目标 → 风控审核 → 确认 → 交易员下单）。"
            + "原有个人持股照常估值、照常分红，可以挂卖单或撤单；个人买单到期一律退回。";
    private static final Set<RoleAccess.Role> FUND_ROLES = EnumSet.of(RoleAccess.Role.RESEARCHER, RoleAccess.Role.PORTFOLIO_MANAGER,
            RoleAccess.Role.RISK_OFFICER, RoleAccess.Role.EXECUTION_TRADER);

    private FundStaffTrading() { }

    /** @param access 任职表 @param person 人物 @param now 时刻 @return 这一刻是不是基金四岗之一的在任者 */
    public static boolean isFundStaff(RoleAccess.State access, String person, long now) {
        if (access == null || person == null) return false;
        for (var a : access.appointments())
            if (a.personPartyId().equals(person) && FUND_ROLES.contains(a.role()) && a.activeAt(now)) return true;
        return false;
    }
}
