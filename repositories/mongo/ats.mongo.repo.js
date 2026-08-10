import { BaseMongoRepository } from './base.mongo.repo.js'
import { COLLECTIONS } from '@/packages/config/constants.js'
export class AtsMongoRepository extends BaseMongoRepository {
  constructor() { super(COLLECTIONS.ATS_REPORTS) }
}
