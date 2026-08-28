import { BaseMongoRepository } from './base.mongo.repo.js'

export class InterviewMongoRepository extends BaseMongoRepository {
  constructor() { super('interview_sessions') }
}
