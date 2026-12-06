// GTH Command Center: Google Ads feed (v2)
// Sends daily campaign numbers, campaign budgets and the search terms that cost
// money to the CRM so Jarvis can answer "any new leads?", "where's money being
// wasted?" and "is anything limited by budget?". Read-only in Google Ads: it
// changes nothing. Install it in one client account, or once in the manager (MCC)
// account to cover every client account under it. Schedule it Hourly.
var CRM_URL = 'https://app.growthehype.ca/api/voice';
var CRM_TOKEN = '__TOKEN__';

function main() {
  var isManager = false;
  try { isManager = typeof AdsManagerApp !== 'undefined' && AdsManagerApp.accounts().get().totalNumEntities() > 0; } catch (e) { isManager = false; }
  if (!isManager) { sendAccount(); return; }
  var it = AdsManagerApp.accounts().get();
  while (it.hasNext()) {
    var a = it.next();
    try { AdsManagerApp.select(a); sendAccount(); } catch (e) { Logger.log('Skipped ' + a.getName() + ': ' + e); }
  }
}

function sendAccount() {
  var acct = AdsApp.currentAccount();
  var tz = acct.getTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var start = Utilities.formatDate(new Date(Date.now() - 30 * 86400000), tz, 'yyyy-MM-dd');
  var start14 = Utilities.formatDate(new Date(Date.now() - 14 * 86400000), tz, 'yyyy-MM-dd');
  var range = "segments.date BETWEEN '" + start + "' AND '" + today + "'";
  var rows = {};
  var it = AdsApp.search(
    'SELECT segments.date, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.phone_calls ' +
    'FROM campaign WHERE ' + range + ' AND metrics.impressions > 0');
  while (it.hasNext()) {
    var r = it.next();
    var key = r.segments.date + '|' + r.campaign.name;
    rows[key] = {
      day: r.segments.date, campaign: r.campaign.name,
      impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0),
      cost: Number(r.metrics.costMicros || 0) / 1e6, conversions: Number(r.metrics.conversions || 0),
      phone_calls: Number(r.metrics.phoneCalls || 0), by_action: {}
    };
  }
  var conv = AdsApp.search(
    'SELECT segments.date, campaign.name, segments.conversion_action_name, metrics.conversions ' +
    'FROM campaign WHERE ' + range + ' AND metrics.conversions > 0');
  while (conv.hasNext()) {
    var c = conv.next();
    var k = c.segments.date + '|' + c.campaign.name;
    if (!rows[k]) rows[k] = { day: c.segments.date, campaign: c.campaign.name, impressions: 0, clicks: 0, cost: 0, conversions: 0, phone_calls: 0, by_action: {} };
    var name = c.segments.conversionActionName;
    rows[k].by_action[name] = (rows[k].by_action[name] || 0) + Number(c.metrics.conversions || 0);
  }
  // Campaign settings: status, daily budget, share of searches lost to budget or rank (last 14 days)
  var campaigns = [];
  try {
    var ci = AdsApp.search(
      'SELECT campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, ' +
      'metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share ' +
      "FROM campaign WHERE segments.date BETWEEN '" + start14 + "' AND '" + today + "' AND campaign.status != 'REMOVED'");
    while (ci.hasNext()) {
      var x = ci.next();
      campaigns.push({ campaign: x.campaign.name, status: x.campaign.status, channel: x.campaign.advertisingChannelType,
        daily_budget: Number((x.campaignBudget && x.campaignBudget.amountMicros) || 0) / 1e6,
        lost_is_budget: Number((x.metrics || {}).searchBudgetLostImpressionShare || 0), lost_is_rank: Number((x.metrics || {}).searchRankLostImpressionShare || 0) });
    }
  } catch (e) { Logger.log('Campaign settings skipped: ' + e); }
  // The search terms that cost the most in the last 14 days
  var terms = [];
  try {
    var ti = AdsApp.search(
      'SELECT search_term_view.search_term, campaign.name, metrics.clicks, metrics.cost_micros, metrics.conversions ' +
      "FROM search_term_view WHERE segments.date BETWEEN '" + start14 + "' AND '" + today + "' AND metrics.cost_micros > 0 " +
      'ORDER BY metrics.cost_micros DESC LIMIT 150');
    while (ti.hasNext()) {
      var t = ti.next();
      terms.push({ term: t.searchTermView.searchTerm, campaign: t.campaign.name, clicks: Number(t.metrics.clicks || 0),
        cost: Number(t.metrics.costMicros || 0) / 1e6, conversions: Number(t.metrics.conversions || 0) });
    }
  } catch (e) { Logger.log('Search terms skipped: ' + e); }
  var list = Object.keys(rows).map(function (k) { return rows[k]; });
  var res = UrlFetchApp.fetch(CRM_URL, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-ads-token': CRM_TOKEN },
    payload: JSON.stringify({ account_cid: acct.getCustomerId(), account_name: acct.getName(), rows: list, campaigns: campaigns, terms: terms, version: 2 })
  });
  Logger.log(acct.getName() + ': CRM answered ' + res.getResponseCode() + ': ' + res.getContentText());
}
