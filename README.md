# Football Empire — Cloudflare deployment

This is a working starter implementation for a Football Empire membership/tips website. It uses Cloudflare Workers, D1 (orders/settings/tips) and R2 (private payment screenshots).

## Included
- Regular KES 850, VIP KES 1,050, VVIP KES 1,550
- M-Pesa destination shown after package selection
- Customer order submission with transaction code and/or screenshot
- Admin password login, manual approve/reject, private screenshot viewing
- Unique membership ticket IDs and order status lookup
- Editable M-Pesa and WhatsApp group/support links
- Tips publishing by membership tier\n- Admin-editable package prices
- Responsible-gambling and 18+ notice

**Important:** This website does not process M-Pesa automatically, verify payments with Safaricom, or automatically approve WhatsApp group requests. Admin must independently confirm each payment and approve join requests in WhatsApp. The group invite link is saved in the admin settings for future customer-facing access workflows.

## Deploy using Cloudflare (Android-friendly via Cloudflare dashboard + GitHub)
1. Create/sign in to a Cloudflare account.
2. Create a D1 database named `football-empire-db`. Copy its database ID into `wrangler.toml`.
3. Create an R2 bucket named `football-empire-payments`.
4. In Cloudflare Workers & Pages, create a Worker and connect this project through a GitHub repository, or deploy with Wrangler from a computer.
5. Set Worker bindings:
   - D1 binding name: `DB`, database: `football-empire-db`
   - R2 binding name: `PAYMENTS`, bucket: `football-empire-payments`
   - Static assets binding: `ASSETS`, directory `public`
6. Run the SQL in `schema.sql` against the D1 database using the Cloudflare D1 Console.
7. Add Worker secret `ADMIN_PASSWORD` with a strong unique password. Do not put it in public files or share it.
8. Deploy. Open the site, then visit the Admin section and sign in.
9. In Admin > Settings, confirm the M-Pesa phone and add your WhatsApp group invitation link when ready.

## Current scope and next integration\nThe included first build handles the membership, manual payment-review, admin and tips workflow. It does **not yet fetch live scores, fixtures, completed results or league standings**; those require a football-data provider and an API key, which should be configured before advertising those sections as live.\n\n## Build/deployment note
The project is supplied as source code and needs the Cloudflare resources and bindings above before it can run online. The website is not live until deployment is completed. Review current Cloudflare pricing, limits and terms before relying on free allowances.

## Security checklist before launch
- Use a strong unique admin password and enable account two-factor authentication.
- Keep the R2 bucket private; do not enable public access to payment screenshots.
- Use HTTPS (Cloudflare provides this on its domain).
- Restrict admin access to trusted people; rotate the password if exposed.
- Publish accurate terms, privacy/contact details, age restrictions and any required Kenyan legal/licensing disclosures.
- Never treat an uploaded screenshot or transaction code as proof by itself. Check the actual M-Pesa receipt/statement before approval.
