import { BaseMongoRepository } from './base.mongo.repo.js'
import { COLLECTIONS } from '@/packages/config/constants.js'
export class JobMongoRepository extends BaseMongoRepository {
  constructor() { super(COLLECTIONS.JOBS) }
}
