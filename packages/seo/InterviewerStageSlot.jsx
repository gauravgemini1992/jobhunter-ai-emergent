// The interview screen on /video-interview and /pricing, as a server page places it: the first interviewer and their drawn face are worked
// out here, on the server, and handed to the screen that loads when the visitor gets near (packages/seo/LazyInterviewerStage.jsx). The code
// that draws a face is therefore not sent to the browser with the page, only the picture it makes.
import LazyInterviewerStage from '@/packages/seo/LazyInterviewerStage'
import { videoInterviewers } from '@/packages/seo/video-interviewers'
import { getInternalLook } from '@/services/interview/avatar/internal/looks.js'
import { renderAvatarSvg } from '@/services/interview/avatar/internal/rig.js'

export default function InterviewerStageSlot() {
  const people = videoInterviewers()
  const person = people[0]
  const look = getInternalLook(person.id)
  const stillHtml = look ? renderAvatarSvg(look, { idPrefix: `ncj-first-${person.id}` }) : ''
  return <LazyInterviewerStage person={person} lines={people.map((p) => p.line)} stillHtml={stillHtml} />
}
