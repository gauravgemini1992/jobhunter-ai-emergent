// Abstract repository. All storage backends must implement this contract.
export class BaseRepository {
  async create(_data) { throw new Error('create not implemented') }
  async findById(_id, _userId) { throw new Error('findById not implemented') }
  async findByUser(_userId, _options) { throw new Error('findByUser not implemented') }
  async update(_id, _userId, _patch) { throw new Error('update not implemented') }
  async delete(_id, _userId) { throw new Error('delete not implemented') }
}
