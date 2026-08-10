'use client'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

export function Shell({ children }) {
  return (
    <div className="min-h-screen grid-bg flex">
      <Sidebar />
      <div className="flex-1 min-w-0 flex flex-col">
        <Topbar />
        <main className="flex-1 px-6 lg:px-10 py-8 max-w-[1500px] w-full mx-auto">{children}</main>
      </div>
    </div>
  )
}
