import { BaseMongoRepository } from './base.mongo.repo.js'

export class FavoriteJobMongoRepository extends BaseMongoRepository {
  constructor() { super('favorite_jobs') }
}
