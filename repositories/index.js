import { ResumeMongoRepository } from './mongo/resume.mongo.repo.js'
import { AtsMongoRepository } from './mongo/ats.mongo.repo.js'
import { JobMongoRepository } from './mongo/job.mongo.repo.js'
import { ApplicationMongoRepository } from './mongo/application.mongo.repo.js'
import { CoachMongoRepository } from './mongo/coach.mongo.repo.js'
import { ActivityMongoRepository } from './mongo/activity.mongo.repo.js'
import { PreferencesMongoRepository } from './mongo/preferences.mongo.repo.js'
import { CareerProfileMongoRepository } from './mongo/career_profile.mongo.repo.js'
import { PricingPlanMongoRepository, SubscriptionMongoRepository } from './mongo/pricing.mongo.repo.js'
import { AiUsageMongoRepository } from './mongo/ai_usage.mongo.repo.js'
import { InterviewMongoRepository } from './mongo/interview.mongo.repo.js'
import { RoadmapMongoRepository } from './mongo/roadmap.mongo.repo.js'
import { FeedbackMongoRepository } from './mongo/feedback.mongo.repo.js'
import { NotificationMongoRepository } from './mongo/notification.mongo.repo.js'
import { SeoPageMongoRepository, RoadmapMongoRepositoryPublic } from './mongo/seo.mongo.repo.js'
import { SavedSearchMongoRepository } from './mongo/saved-search.mongo.repo.js'
import { FavoriteJobMongoRepository } from './mongo/favorite-job.mongo.repo.js'
import { JobViewHistoryMongoRepository } from './mongo/job-view-history.mongo.repo.js'
import { ResumeVersionMongoRepository } from './mongo/resume-version.mongo.repo.js'
import { OfferMongoRepository } from './mongo/offer.mongo.repo.js'
import { InterviewRecordingMongoRepository } from './mongo/interview-recording.mongo.repo.js'
import {
  FeatureRegistryRepo, FeatureUsageRepo, UsageHistoryRepo,
  PaymentRepo, PaymentEventRepo, SubscriptionLogRepo,
  CouponRepo, ReferralRepo, ReferralRewardRepo, AuditLogRepo,
} from './mongo/subscription-suite.repos.js'

export const repos = {
  resume: new ResumeMongoRepository(),
  ats: new AtsMongoRepository(),
  job: new JobMongoRepository(),
  application: new ApplicationMongoRepository(),
  coach: new CoachMongoRepository(),
  activity: new ActivityMongoRepository(),
  preferences: new PreferencesMongoRepository(),
  careerProfile: new CareerProfileMongoRepository(),
  pricing: new PricingPlanMongoRepository(),
  subscription: new SubscriptionMongoRepository(),
  aiUsage: new AiUsageMongoRepository(),
  interview: new InterviewMongoRepository(),
  roadmap: new RoadmapMongoRepository(),
  feedback: new FeedbackMongoRepository(),
  notification: new NotificationMongoRepository(),
  seoPage: new SeoPageMongoRepository(),
  publicRoadmap: new RoadmapMongoRepositoryPublic(),
  savedSearch: new SavedSearchMongoRepository(),
  favoriteJob: new FavoriteJobMongoRepository(),
  jobViewHistory: new JobViewHistoryMongoRepository(),
  resumeVersion: new ResumeVersionMongoRepository(),
  offer: new OfferMongoRepository(),
  interviewRecording: new InterviewRecordingMongoRepository(),
  // v3.1.1a \u2014 Commercial Architecture Foundation
  featureRegistry:   new FeatureRegistryRepo(),
  featureUsage:      new FeatureUsageRepo(),
  usageHistory:      new UsageHistoryRepo(),
  payment:           new PaymentRepo(),
  paymentEvent:      new PaymentEventRepo(),
  subscriptionLog:   new SubscriptionLogRepo(),
  coupon:            new CouponRepo(),
  referral:          new ReferralRepo(),
  referralReward:    new ReferralRewardRepo(),
  auditLog:          new AuditLogRepo(),
}
