// Cookie Policy. It says only what the site really loads today, so keep it in step with:
//   packages/ui/consent/CookieConsent.jsx          the banner and where the choice is saved
//   packages/ui/analytics/AnalyticsProviders.jsx   Google Analytics 4, Microsoft Clarity, the page-visit record and Sentry
//   components/billing/razorpay-checkout-button.jsx  the payment window (loaded only when someone chooses to pay)
// and with the "Cookies and similar technology" section of privacy.js, which tells the same story in short.
// Plain data, no React; the email address and dates come from business.js.

import { P, mail } from './_shared'

export const cookies = {
  slug: 'cookies',
  title: 'Cookie Policy',
  summary: 'The few cookies and similar tools Not Cooked Jobs uses, what each one is for, which ones need your consent and how to change your choice.',
  updated: P.updated,
  glance: [
    { icon: 'lock', title: 'Essential: always on', text: 'Sign-in and your cookie choice. The Service does not work without them.', to: 'essential' },
    { icon: 'eye', title: 'Analytics: only if you accept', text: 'Google Analytics and Microsoft Clarity load only after you accept them.', to: 'analytics' },
    { icon: 'check', title: 'No advertising cookies', text: 'We do not use marketing or advertising cookies today.', to: 'marketing' },
    { icon: 'cookie', title: 'Change your mind any time', text: 'Use "Cookie settings" at the bottom of any page. Your saved answers are shown again.', to: 'your-choices' },
  ],
  sections: [
    {
      id: 'what-they-are',
      heading: 'What cookies are',
      blocks: [
        {
          type: 'p',
          text: 'A cookie is a small file that a website saves in your browser. Browsers also have other places where a site can keep small pieces of information on your device, such as local storage. On this page, "cookies" means both. We use as few as we can.',
        },
        {
          type: 'p',
          text: 'This page is about cookies only. How we handle personal data in general is in our [Privacy Policy](/privacy).',
        },
      ],
    },
    {
      id: 'essential',
      heading: 'Essential: always on',
      blocks: [
        {
          type: 'p',
          text: 'These are needed to sign you in and keep the Service secure. The Service does not work without them, so the banner does not let you switch them off.',
        },
        {
          type: 'ul',
          items: [
            '**Sign-in.** Clerk, our sign-in provider, sets cookies that keep you signed in and help protect your account from misuse.',
            '**Your cookie choice.** What you pick in the cookie banner is saved in your browser\'s local storage, on your device. It is not sent to our servers.',
          ],
        },
      ],
    },
    {
      id: 'analytics',
      heading: 'Analytics: only if you accept',
      blocks: [
        {
          type: 'p',
          text: 'Two tools help us see which parts of the Service people use and where they get stuck. Neither loads unless you accept analytics in the banner.',
        },
        {
          type: 'ul',
          items: [
            '**Google Analytics 4** measures how the Service is used. It sees the pages you view and your browser and device details. It anonymises IP addresses, and we switch off its advertising features.',
            '**Microsoft Clarity** shows us where people get stuck on a page. It records how you move, click and scroll on a page, and what is shown on the screen. It starts only on our public pages, not in the signed-in app or on the sign-in pages. If a visit carries on from a public page into the app, we ask Clarity to hide the text and form fields there.',
          ],
        },
        {
          type: 'p',
          text: 'They load after you choose "Accept all", or turn on Analytics under "Manage preferences". If you choose "Reject", close the banner, or have not chosen yet, they do not load.',
        },
      ],
    },
    {
      id: 'marketing',
      heading: 'Marketing: none',
      blocks: [
        {
          type: 'p',
          text: 'We do not use marketing or advertising cookies. The banner shows a Marketing switch that is kept for the future and does nothing today. If we ever add such cookies, we will ask for your consent first and change this page.',
        },
      ],
    },
    {
      id: 'payments',
      heading: 'Payments',
      blocks: [
        {
          type: 'p',
          text: 'When you choose to pay, the payment window opens from Razorpay, our payment provider. Razorpay may use its own cookies and similar technology to take the payment and to detect fraud. We do not control them. They are described in [Razorpay\'s privacy policy](https://razorpay.com/privacy/). Nothing from Razorpay loads until you choose a plan and open the payment window.',
        },
      ],
    },
    {
      id: 'without-cookies',
      heading: 'Records that do not depend on your choice',
      blocks: [
        {
          type: 'p',
          text: 'Two things run whether or not you accept analytics. Neither is a marketing tool and neither needs a cookie on your device.',
        },
        {
          type: 'ul',
          items: [
            '**Page-visit records.** Our server keeps a basic record of each page view. It holds the page, whether it was the first page of your visit, the site you came from, the campaign tag in the link you used (if the link had one), your browser, device type and screen size, your language, your country (the country only, and only where our hosting provider reports it), your user ID if you are signed in, and a one-way hash of your IP address. It does not keep the IP address itself. The [Privacy Policy](/privacy#retention) says how long these records are kept.',
            '**Error monitoring.** We use Sentry to find and fix crashes. It receives the error message, the page address and your browser and device details.',
          ],
        },
      ],
    },
    {
      id: 'your-choices',
      heading: 'Your choices',
      blocks: [
        {
          type: 'ul',
          items: [
            'The cookie banner appears the first time you visit. "Accept all" allows analytics, "Reject" allows only the essential cookies, and "Manage preferences" lets you choose. Closing the banner counts as "Reject".',
            'To change your choice later, use the "Cookie settings" link at the bottom of every page. It opens the same choices with your saved answers. If you turn analytics off, the page reloads so that the tools stop at once. Clearing this site\'s data in your browser settings also shows the banner again.',
            'You can also block or delete cookies in your browser settings at any time. If you block the essential cookies, you will not be able to sign in.',
          ],
        },
      ],
    },
    {
      id: 'contact',
      heading: 'Contact',
      blocks: [
        {
          type: 'p',
          text: `Questions about cookies: ${mail('privacy')}. We answer ${P.supportHours}.`,
        },
      ],
    },
  ],
}

export default cookies
