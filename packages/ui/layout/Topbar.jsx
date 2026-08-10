'use client'
import { Search, Bell, Sparkles, LogOut } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '../ThemeToggle'
import { UserButton, SignOutButton } from '@clerk/nextjs'

export function Topbar({ actionButton }) {
  return (
    <div className="sticky top-0 z-30 flex items-center gap-4 px-6 lg:px-10 py-4 border-b border-border/40 bg-[hsl(var(--topbar))]/85 backdrop-blur-xl">
      <div className="flex-1 max-w-xl relative">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input placeholder="Search jobs, companies or skills…" className="pl-11 pr-16 h-11 bg-secondary/60 border-border/60 rounded-2xl" />
        <kbd className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono px-2 py-1 rounded-md bg-background/60 border border-border/50 text-muted-foreground">⌘K</kbd>
      </div>
      <div className="flex items-center gap-2">
        <ThemeToggle />
        <button className="relative w-11 h-11 rounded-2xl grid place-items-center bg-secondary/60 hover:bg-secondary">
          <Bell className="w-4 h-4" />
          <span className="absolute top-2 right-2 min-w-4 h-4 px-1 rounded-full bg-purple-500 text-[9px] font-bold text-white grid place-items-center">3</span>
        </button>
        {actionButton || (
          <Button className="hidden md:flex bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 h-11 px-4"><Sparkles className="w-4 h-4" /> AI Summary</Button>
        )}
        <div className="lg:hidden flex items-center gap-2">
          <UserButton afterSignOutUrl="/" />
          <SignOutButton redirectUrl="/"><button className="w-11 h-11 rounded-2xl bg-secondary/60 hover:bg-red-500/20 hover:text-red-400 grid place-items-center" aria-label="Sign out"><LogOut className="w-4 h-4" /></button></SignOutButton>
        </div>
      </div>
    </div>
  )
}
