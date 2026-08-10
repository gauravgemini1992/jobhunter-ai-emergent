import { BaseMongoRepository } from './base.mongo.repo.js'
import { COLLECTIONS } from '@/packages/config/constants.js'
export class CoachMongoRepository extends BaseMongoRepository {
  constructor() { super(COLLECTIONS.COACH_CONVERSATIONS) }
}
