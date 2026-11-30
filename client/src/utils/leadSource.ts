type LeadSourceInfo = {
  source?: string | null;
  sourceDetail?: string | null;
  sourceTeamMemberName?: string | null;
  referredBy?: string | null;
  referrerPhone?: string | null;
  channelPartner?: string | null;
  suryamitra?: string | null;
};

export function leadSourceText(lead: LeadSourceInfo): string {
  const lines: string[] = [];
  if (lead.source) lines.push(lead.source);
  if (lead.source === "Referral" || (!lead.source && (lead.referredBy || lead.referrerPhone))) {
    if (lead.referredBy) lines.push(`Referral name: ${lead.referredBy}`);
    if (lead.referrerPhone) lines.push(`Referral mobile: ${lead.referrerPhone}`);
  }
  if (lead.source === "Other" && lead.sourceDetail) lines.push(lead.sourceDetail);
  if (lead.source === "Team Member" && lead.sourceTeamMemberName) lines.push(`Team member: ${lead.sourceTeamMemberName}`);
  if (lead.channelPartner) lines.push(`CP: ${lead.channelPartner}`);
  if (lead.suryamitra) lines.push(`SM: ${lead.suryamitra}`);
  if (lead.source && !["Referral", "Other", "Team Member"].includes(lead.source) && (lead.referredBy || lead.referrerPhone)) {
    if (lead.referredBy) lines.push(`Referred by: ${lead.referredBy}`);
    if (lead.referrerPhone) lines.push(`Referrer mobile: ${lead.referrerPhone}`);
  }
  return [...new Set(lines)].join("\n");
}
