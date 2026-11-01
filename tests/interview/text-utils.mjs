// services/interview/text-utils.js: the small text helpers the answer analysis, the question validator and the
// continuity engine share. Plain node, no alias needed.
import { createSuite } from './internal-avatar-test-kit.mjs'
import { contentTokensOf, jaccard, similarity, wordCount, compactKey, sentencesOf, stemOf, stemsOf } from '../../services/interview/text-utils.js'

const t = createSuite('text-utils')

t.section('content words')
t.eq(contentTokensOf('The Kafka consumer, with Node.js and C++.'), ['kafka', 'consumer', 'node.js', 'c++'], 'filler words go, tech names with . + # survive')
t.eq(contentTokensOf(''), [], 'empty text has no tokens')
t.eq(contentTokensOf(null), [], 'null is safe')
t.eq(contentTokensOf(undefined), [], 'undefined is safe')
t.eq(contentTokensOf('a an of it'), [], 'one and two letter words are dropped')
t.eq(contentTokensOf('...kafka...'), ['kafka'], 'dots at the edges of a word are trimmed')

t.section('overlap')
t.near(jaccard(['a', 'b'], ['b', 'c']), 1 / 3, 1e-9, 'one shared of three distinct')
t.eq(jaccard([], []), 0, 'two empty lists overlap by 0')
t.eq(jaccard(['a'], []), 0, 'one empty list overlaps by 0')
t.eq(jaccard(null, ['a']), 0, 'null is safe')
t.eq(jaccard(['a', 'a', 'b'], ['b', 'a']), 1, 'duplicates do not count twice')
t.eq(similarity('kafka consumer lag', 'kafka consumer lag'), 1, 'identical text')
t.eq(similarity('kafka consumer lag', 'nursing handover notes'), 0, 'unrelated text')
t.ok(similarity('how did you cut consumer lag', 'how did you reduce consumer lag') > 0.4, 'near-identical wording overlaps a lot')

t.section('counting and keys')
t.eq(wordCount('  a  b c '), 3, 'whitespace is collapsed')
t.eq(wordCount(''), 0, 'empty is 0')
t.eq(wordCount(null), 0, 'null is 0')
t.eq(compactKey('Node.js / C++ !'), 'nodejsc', 'letters and digits only, lower-cased')
t.eq(compactKey(null), '', 'null is empty')

t.section('sentences')
t.eq(sentencesOf('First one. Second one? Third! Fourth.'), ['First one.', 'Second one?', 'Third!', 'Fourth.'], 'split after . ? !')
t.eq(sentencesOf(''), [], 'empty text has no sentences')
t.eq(sentencesOf('Use Node.js 22 for this. It works.'), ['Use Node.js 22 for this.', 'It works.'], 'a dot inside a name is not a sentence end')
t.eq(sentencesOf('One sentence only'), ['One sentence only'], 'no final punctuation')

t.section('stems: forms of one word meet')
t.eq(stemOf('deploy'), stemOf('deployed'), 'deploy / deployed')
t.eq(stemOf('deploy'), stemOf('deploying'), 'deploy / deploying')
t.eq(stemOf('consumer'), stemOf('consumers'), 'consumer / consumers')
t.eq(stemOf('query'), stemOf('queries'), 'query / queries')
t.eq(stemOf('rebalance'), stemOf('rebalanced'), 'rebalance / rebalanced')
t.eq(stemOf('rebalance'), stemOf('rebalances'), 'rebalance / rebalances')
t.eq(stemOf('rebalance'), stemOf('rebalancing'), 'rebalance / rebalancing')
t.eq(stemOf('process'), stemOf('processes'), 'process / processes')
t.eq(stemOf('box'), stemOf('boxes'), 'box / boxes')
t.eq(stemOf('database'), stemOf('databases'), 'database / databases')

t.section('stems: words that must stay apart or intact')
t.eq(stemOf('process'), 'process', 'process is not a plural')
t.eq(stemOf('status'), 'status', 'status is not a plural')
t.eq(stemOf('analysis'), 'analysis', 'analysis is not a plural')
t.eq(stemOf('is'), 'is', 'short words are untouched')
t.eq(stemOf('Kafka'), 'kafka', 'lower-cased')
t.eq(stemOf(null), '', 'null is empty')
t.eq(stemOf(undefined), '', 'undefined is empty')
t.ok(stemOf('processing') !== stemOf('processor'), 'processing and processor are different things')

t.section('stems of a text')
t.eq(stemsOf('Deploying the databases and queries'), ['deploy', 'databas', 'query'], 'content words only, stemmed, in order')
t.eq(stemsOf(''), [], 'empty')

t.finish()
