// "Did the PAID part of the work really happen?" -- the answer a service gives the route that is about to take a use.
//
// A plan use is taken only for work that ran: the model answered, the embeddings came back, the job boards gave an answer. A canned reply after
// an AI failure, a lexical-only result because the embeddings were down, or a static "upload your resume" card did not cost us anything, so it
// must not cost the person a use. The service marks its result; the route settles only when the mark says the work ran:
//
//   return workDone({ reply, ... }, aiUsed)                       // in the service
//   if (didWork(out)) await planSettle(guard, userId, feature)    // in the route
//
// The mark is a property that is NOT enumerable: it is not in the JSON that goes to the browser and not in `{ ...result }`, so no response
// changes shape because of it.
export function workDone(result, ran) {
  if (result && typeof result === 'object' && Object.isExtensible(result)) {
    Object.defineProperty(result, 'work_done', { value: !!ran, enumerable: false, configurable: true })
  }
  return result
}
export const didWork = (result) => result?.work_done === true
export const skippedWork = (result) => result?.work_done === false
