// GTH Command Center: Google Ads feed
// Sends this account's daily campaign numbers (last 30 days, including today) to the
// CRM so Jarvis can answer "any new leads or calls?". Read-only in Google Ads: it
// changes nothing in the account. Schedule it Hourly.
var CRM_URL = 'https://app.growthehype.ca/api/voice';
var CRM_TOKEN = '__TOKEN__';

function main() {
  var acct = AdsApp.currentAccount();
  var tz = acct.getTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var start = Utilities.formatDate(new Date(Date.now() - 30 * 86400000), tz, 'yyyy-MM-dd');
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
  var list = Object.keys(rows).map(function (k) { return rows[k]; });
  var res = UrlFetchApp.fetch(CRM_URL, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-ads-token': CRM_TOKEN },
    payload: JSON.stringify({ account_cid: acct.getCustomerId(), account_name: acct.getName(), rows: list })
  });
  Logger.log('CRM answered ' + res.getResponseCode() + ': ' + res.getContentText());
}
