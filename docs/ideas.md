# Ideas

Which idea brought the customers who paid? A campaign, an email and a page about the same idea have different names, so nobody can add them up. This page follows one ID, such as `PL014`, from the ad to the payment, and divides what new customers earned in 60 days by what the idea cost.

## Set it up

1. **Choose an ID**: two to four letters and three digits. Name it on the Ideas page.
2. **Put it in the ad**: in the name (`PL014_dinner_video_v1`) and in the link (`utm_campaign=PL014`, or `idea_id=PL014` if `utm_campaign` is taken). On Meta the link part goes in "URL parameters", on Google in the final URL suffix.
3. **Keep it on the site**: load the tracking server's `tag.js` and call `sst.idea(consent)` on every page. It remembers the first idea that brought the visitor, in a first-party cookie and only with ad storage granted, and fills hidden inputs named `idea_id`.
4. **Hand it to the sale**: a CRM property (`idea_id` in HubSpot, `Idea_ID__c` in Salesforce, included in the webhook) or an order attribute `_idea_id` in Shopify or WooCommerce. A Shopify order without the attribute uses its landing page's address.
5. **Payments** then arrive with each daily sync from the tracking server (0.4.0 or later). Without that server, upload a CSV: `date`, `customer`, `amount` and `idea_id`, and optionally `id`, `refunded`, `currency`, `status`, `new customer`.

Set `TRACKING_URL` and `TRACKING_ADMIN_TOKEN` (Docker Compose does), and the margin under Connections → What a sale earns.

## Where the platforms get in the way

- **Google search ads have no name.** The API's `ad.name` exists for display, video and Demand Gen ads. For the rest the ad group's name counts, then the campaign's. Performance Max reports asset groups, not ads.
- **Meta hides deleted ads** from an ad-level report unless their status is asked for, though their spend stays in the campaign's total. The sync asks for every status.
- **Meta's `{{ad.name}}` is a snapshot** of the name at first publication. Renaming a live ad to add its ID does not change its link. Type the ID.

Sources: [Ad](https://developers.google.com/google-ads/api/reference/rpc/v25/Ad) and [asset group reporting](https://developers.google.com/google-ads/api/performance-max/asset-group-reporting) (Google Ads API), [object status](https://developers.facebook.com/docs/marketing-api/best-practices/manage-your-ad-object-status) and [URL tags](https://developers.facebook.com/docs/instagram/ads-api/guides/url-tags-for-tracking) (Meta).

## The rules

- **Nothing is guessed.** No ID, two IDs in one name, or a name and a link that disagree: unknown.
- **Spend always adds up to the campaign totals.** Single ads say how to split them. Whatever they leave over goes by the ID in the campaign's name, or to unknown.
- **A customer belongs to the idea on their first payment** and stays there.
- **Payback** = margin on payments in days 0 to 59 after the first one, refunds taken off, ÷ spend. Only spend old enough for every customer to have had 60 days counts.
- **Leads take time to pay.** Customers are dated back by half the "days until a lead becomes a customer" set under Connections; for a store, not at all. This is an assumption about the average wait.
- **The bar** is 1.00× for a store. A subscription cannot return its cost in 60 days, so its bar is what a customer who pays back exactly on target would have returned by then.
- **The range** allows for customers arriving by chance and differing in size (relative error √Σm² ÷ Σm). With no customers yet, the upper end is three average ones. A verdict needs the whole range on one side of the bar.
- **"Fix its links first"** replaces "not earned back" when enough spend went through links without the ID to explain the shortfall.

## Does it add up?

For each whole month and account, in its own currency: this app's spend against the total you read off Google Ads or Ads Manager, and payments against Shopify and your payment provider. Within 1% is green. Typing the outside total is the point: a number this app fetched itself cannot show that this app is wrong.

## How it was checked

`node scripts/validate-ideas.mjs 200` generates 200 sets of payments per sample business from known costs per customer, and compares the table with the truth:

| Business | idea-runs | cost per customer, estimated ÷ true (all runs together) | true payback inside the range | verdicts given | of those, wrong side of the bar | spend adds up, worst error |
|---|---|---|---|---|---|---|
| D2C online store | 600 | 1.01 | 96% | 69% | 0.0% | 0.00 |
| B2C subscription app | 400 | 1.02 | 90% | 100% | 0.0% | 0.00 |
| B2B SaaS | 800 | 1.11 | 96% | 19% | 2.6% | 0.00 |

B2B costs come out about a tenth too high: with an even wait of 0 to 60 days, customers of an idea's first weeks are partly dated to before it started. With a customer every few days, most ideas stay "too close to tell", which is the honest answer.

## What it does not show

- **Whether the idea caused the sale.** Someone who would have bought anyway counts in full. Only a holdout or geo test shows that.
- Returning customers whose earlier payments are not in the ledger look new. In the first weeks after starting it, that flatters ideas shown to existing customers.
- People who refuse ad storage and come back later, or change device, arrive as unknown.
- WooCommerce refunds are not recorded, nor Shopify refunds in a currency other than the order's.
- The live Google and Meta calls for single ads have not been run against a real account here; parsing is tested against responses shaped like the documentation.
