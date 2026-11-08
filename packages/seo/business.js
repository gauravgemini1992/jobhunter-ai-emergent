// Who we are, and the numbers every public policy page quotes. This is the ONE place to change them.
//
// Nothing is typed twice: the Terms, Privacy, Cancellation and Refund, Shipping and Delivery, Contact and Pricing pages
// all read this file (and services/entitlements/plan.catalog.js for prices and limits), and
// tests/policy/policy-content.test.mjs checks that they agree with it.
//
// Details we do not have yet are `null`. A null is never printed: the pages simply leave that line out, and
// missingOperatorDetails() lists what is still empty so the gap stays visible (the test prints a WARNING, and fails under
// NCJ_POLICY_STRICT=1). Fill them in before the pages go live. Razorpay's website review and India's
// e-commerce and IT rules expect a legal name, an address, a contact number and the Grievance Officer's name.

export const BUSINESS = {
  brand: 'Not Cooked Jobs',
  shortName: 'NCJ',
  domain: 'notcookedjobs.com',
  siteUrl: 'https://www.notcookedjobs.com',

  // One paragraph, used by the Terms. Describes only what the product does today.
  serviceDescription:
    'Not Cooked Jobs is an online career toolkit for job seekers. It checks and improves resumes, matches them against job '
    + 'descriptions, helps you search jobs collected from public company career pages and job boards, keeps track of your '
    + 'applications and offers, and runs practice interviews with an AI interviewer, live on video, by voice or by typing. '
    + 'There is a free plan to try the tools, and paid plans give you more time and higher monthly limits.',

  // The person or company behind the service. Supplied by the owner on 4 November 2026 (there is no registered company yet, so
  // the owner runs the service in his own name). A detail that is null is simply left off the pages. addressLines is a list of
  // lines, for example ['12 Example Road', 'Bengaluru, Karnataka 560001']. legalForm is optional ("sole proprietor", "private
  // limited company"); the Terms read it as "a sole proprietor". When a company is registered, change legalName, legalForm and
  // the address here, and the Grievance Officer below if that is someone else.
  operator: {
    legalName: 'Gaurav Gangadhar Hegde', // as on the owner's PAN
    legalForm: 'sole proprietor',
    tradingName: 'Not Cooked Jobs',
    addressLines: ['Door No 26, Maha Building', 'Mahalaxmi Layout', 'Bengaluru, Karnataka 560010'],
    phone: '+91 83696 69969',
  },

  // Required by the IT Rules, 2021 (Rule 3(2)) for the Terms and the Contact page. The owner chose, on 4 November 2026, to be
  // named as the Grievance Officer himself.
  grievanceOfficer: {
    name: 'Gaurav Gangadhar Hegde',
    designation: 'Grievance Officer',
    email: 'grievance@notcookedjobs.com',
  },

  emails: {
    support: 'support@notcookedjobs.com',
    billing: 'billing@notcookedjobs.com',
    privacy: 'privacy@notcookedjobs.com',
    legal: 'legal@notcookedjobs.com',
    grievance: 'grievance@notcookedjobs.com',
    security: 'security@notcookedjobs.com',
    hello: 'hello@notcookedjobs.com',
    sales: 'sales@notcookedjobs.com',
    teams: 'teams@notcookedjobs.com',
    partners: 'partners@notcookedjobs.com',
    press: 'press@notcookedjobs.com',
  },

  // Numbers the policies promise. Every "within N days / hours" in the public text is one of these.
  // "Working day" always means Monday to Friday, excluding public holidays in India (the text says so where it first matters).
  policy: {
    updated: '9 November 2026', // 9 Nov: the Privacy and Cookies pages describe the fuller page-visit record (first page of a visit, campaign tag, country) and where Microsoft Clarity runs; 7 Nov: the mobile number asked once on first sign-in is required (it was optional on 4 November); change TERMS_VERSION (services/users/consent-wording.js) with it
    minAge: 18, // under 18 is a child under the Digital Personal Data Protection Act, 2023, so we do not offer the service to them
    refundWindowWorkingDays: 7, // first purchase of a paid plan, and an unused extra video interview: ask within this many working days of paying
    lightUsePercent: 10, // at most this share of the plan's AI actions used, and no interview started, to qualify for the first-purchase refund
    repeatRefundHours: 48, // a later purchase of a plan (bought again, or more time added): tell us this soon after paying and have not used it
    refundCreditWorkingDays: 7, // an approved refund normally reaches the original payment method within this many working days of the approval
    supportReplyWorkingDays: 2,
    grievanceAckHours: 24,
    grievanceResolveDays: 15,
    activationCheckMinutes: 30, // a plan or credit that is still not active this long after payment is a problem to report
    privacyRequestReplyDays: 30, // access, correction and deletion requests
    liabilityCapMonths: 3,
    supportHours: 'Monday to Friday, 09:00 to 21:00 IST', // the owner asked for 9am to 9pm on 4 November 2026; the days stay Monday to Friday like a working day
    workingDays: 'Monday to Friday, excluding public holidays in India',
    governingLaw: 'India',
    courts: 'Bengaluru, Karnataka',
  },
}

// The operator and Grievance Officer details that are still empty, as dotted names.
export function missingOperatorDetails() {
  const out = []
  const op = BUSINESS.operator
  if (!op.legalName) out.push('operator.legalName')
  if (!op.addressLines || op.addressLines.length === 0) out.push('operator.addressLines')
  if (!op.phone) out.push('operator.phone')
  if (!BUSINESS.grievanceOfficer.name) out.push('grievanceOfficer.name')
  return out
}
