// The two letters of an interviewer's name on a plain tile: what stands in for the face while the drawn one is not there (before the screen is
// loaded, or when a face cannot be drawn). Shared by the interviewer screens on the home page, /video-interview and /pricing.
export default function InterviewerInitials({ name }) {
  const letters = String(name || '').split(/\s+/).map((part) => part.charAt(0)).join('').slice(0, 2)
  return <span className="grid h-full w-full place-items-center bg-[#1d1738] font-display text-4xl text-primary/80">{letters}</span>
}
