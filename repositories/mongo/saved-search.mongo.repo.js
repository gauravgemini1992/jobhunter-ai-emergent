import { BaseMongoRepository } from './base.mongo.repo.js'

export class SavedSearchMongoRepository extends BaseMongoRepository {
  constructor() { super('saved_searches') }
}
