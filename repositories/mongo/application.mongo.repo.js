import { BaseMongoRepository } from './base.mongo.repo.js'
import { COLLECTIONS } from '@/packages/config/constants.js'
export class ApplicationMongoRepository extends BaseMongoRepository {
  constructor() { super(COLLECTIONS.APPLICATIONS) }
}
