import { repos } from '@/repositories'
import { APPLICATION_STATUS } from '@/packages/config/constants'

export class ApplicationsService {
  async list(userId) { return repos.application.findByUser(userId, { limit: 200 }) }
  async create(userId, data) {
    if (data.status && !APPLICATION_STATUS.includes(data.status)) data.status = 'wishlist'
    return repos.application.create({ userId, status: 'wishlist', ...data })
  }
  async update(id, userId, patch) {
    if (patch.status && !APPLICATION_STATUS.includes(patch.status)) delete patch.status
    return repos.application.update(id, userId, patch)
  }
  async remove(id, userId) { return repos.application.delete(id, userId) }
  async byStatus(userId) {
    const all = await this.list(userId)
    const grouped = Object.fromEntries(APPLICATION_STATUS.map(s => [s, []]))
    for (const a of all) (grouped[a.status] ||= []).push(a)
    return grouped
  }
}
export const applicationsService = new ApplicationsService()
