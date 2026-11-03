// The interview screen on /video-interview and /pricing, as a server page places it: the nine interviewers are worked out here, on the server
// (packages/seo/video-interviewers.js reads the roster and the list of recordings), and handed to the screen as plain data. The roster itself is
// therefore not sent to the browser with the page, only the nine small records the screen shows.
import InterviewerStage from '@/packages/seo/InterviewerStage'
import { videoInterviewers } from '@/packages/seo/video-interviewers'

export default function InterviewerStageSlot() {
  return <InterviewerStage people={videoInterviewers()} />
}
