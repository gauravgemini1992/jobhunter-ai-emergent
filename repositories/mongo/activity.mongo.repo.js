import { BaseMongoRepository } from './base.mongo.repo.js'
import { COLLECTIONS } from '@/packages/config/constants.js'
export class ActivityMongoRepository extends BaseMongoRepository {
  constructor() { super(COLLECTIONS.ACTIVITY) }
}
