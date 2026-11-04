// Semantic ATS Intelligence Engine
// Goes beyond keyword matching to understand:
//   - Role equivalency (e.g., "Customer Success Manager" ≈ "Client Success Lead")
//   - Transferable skills (e.g., "AWS" ≈ "Cloud Infrastructure")
//   - Related experience (e.g., "Led team of 8" ≈ "Managed 10-person org")
// Uses OpenAI text-embedding-3-small + cosine similarity.
import { embeddingsService, cosine } from '@/services/ai/embeddings.service'
import { workDone } from '@/services/gating/work-flag.js'

const SIMILARITY_THRESHOLDS = {
  equivalent:      0.82, // very likely same concept
  strong_related:  0.72, // clearly related
  weak_related:    0.60, // loosely related
}

const ROLE_FAMILIES = [
  { canonical: 'Customer Success Manager', aliases: ['Client Success Lead', 'CS Manager', 'Customer Success Lead', 'Client Success Manager', 'Customer Experience Manager', 'Account Success Manager'] },
  { canonical: 'Enterprise Account Manager', aliases: ['Strategic Account Manager', 'Enterprise AE', 'Enterprise Account Executive', 'Key Account Manager', 'Named Account Manager'] },
  { canonical: 'Business Development Manager', aliases: ['Growth Manager', 'BD Manager', 'Business Development Lead', 'Sales Development Manager', 'Partnership Manager'] },
  { canonical: 'Product Manager', aliases: ['Senior Product Manager', 'PM', 'Group Product Manager', 'Product Owner', 'Technical Product Manager', 'Principal PM'] },
  { canonical: 'Software Engineer', aliases: ['Software Developer', 'SDE', 'Backend Engineer', 'Full Stack Engineer', 'Application Engineer', 'Software Development Engineer'] },
  { canonical: 'Data Scientist', aliases: ['ML Engineer', 'Machine Learning Engineer', 'Applied Scientist', 'Data Analyst', 'Research Scientist', 'AI Engineer'] },
  { canonical: 'DevOps Engineer', aliases: ['Site Reliability Engineer', 'SRE', 'Platform Engineer', 'Cloud Engineer', 'Infrastructure Engineer', 'Systems Engineer'] },
  { canonical: 'UX Designer', aliases: ['UI Designer', 'Product Designer', 'UX/UI Designer', 'Interaction Designer', 'User Experience Designer'] },
  { canonical: 'Marketing Manager', aliases: ['Growth Marketing Manager', 'Digital Marketing Manager', 'Content Marketing Manager', 'Brand Manager', 'Product Marketing Manager'] },
  { canonical: 'Data Engineer', aliases: ['Analytics Engineer', 'ETL Engineer', 'BI Engineer', 'Data Platform Engineer'] },
]

const SKILL_EQUIVALENCES = [
  { canonical: 'AWS', aliases: ['Amazon Web Services', 'AWS Cloud', 'EC2', 'S3', 'Lambda'] },
  { canonical: 'GCP', aliases: ['Google Cloud', 'Google Cloud Platform', 'BigQuery', 'Cloud Run'] },
  { canonical: 'Azure', aliases: ['Microsoft Azure', 'Azure Cloud', 'Azure Functions'] },
  { canonical: 'React', aliases: ['ReactJS', 'React.js', 'React Native', 'Next.js'] },
  { canonical: 'Node.js', aliases: ['NodeJS', 'Node', 'Express', 'Nest.js'] },
  { canonical: 'Kubernetes', aliases: ['K8s', 'EKS', 'GKE', 'AKS', 'OpenShift'] },
  { canonical: 'Machine Learning', aliases: ['ML', 'Deep Learning', 'AI/ML', 'Neural Networks', 'TensorFlow', 'PyTorch'] },
  { canonical: 'SQL', aliases: ['MySQL', 'PostgreSQL', 'Postgres', 'MSSQL', 'Oracle SQL', 'Snowflake', 'BigQuery SQL'] },
  { canonical: 'NoSQL', aliases: ['MongoDB', 'DynamoDB', 'Cassandra', 'Redis', 'Firestore'] },
  { canonical: 'Leadership', aliases: ['Team Leadership', 'People Management', 'Mentoring', 'Managing engineers', 'Team lead'] },
  { canonical: 'Stakeholder Management', aliases: ['Cross-functional collaboration', 'Executive communication', 'Client management', 'Business partner engagement'] },
  { canonical: 'Agile', aliases: ['Scrum', 'Kanban', 'SAFe', 'Sprint planning'] },
]

export class SemanticAtsService {
  /**
   * Given a candidate role title, find the closest canonical role family + confidence.
   * Combines lexical alias lookup + embedding similarity for robust matching.
   */
  async matchRole(candidateTitle, target) {
    if (!candidateTitle || !target) return null
    const cLower = candidateTitle.toLowerCase().trim()
    const tLower = target.toLowerCase().trim()

    // 1) Direct alias hit
    for (const fam of ROLE_FAMILIES) {
      const all = [fam.canonical, ...fam.aliases].map(x => x.toLowerCase())
      if (all.includes(cLower) && all.includes(tLower)) {
        return { equivalent: true, similarity: 1.0, family: fam.canonical, method: 'alias' }
      }
    }
    // 2) Embedding similarity
    const [a, b] = await embeddingsService.embedMany([candidateTitle, target])
    if (!a || !b) return { equivalent: false, similarity: 0, method: 'no_embedding' }
    const s = cosine(a, b)
    let tier = 'unrelated'
    if (s >= SIMILARITY_THRESHOLDS.equivalent) tier = 'equivalent'
    else if (s >= SIMILARITY_THRESHOLDS.strong_related) tier = 'strong_related'
    else if (s >= SIMILARITY_THRESHOLDS.weak_related) tier = 'weak_related'
    return {
      equivalent: s >= SIMILARITY_THRESHOLDS.equivalent,
      similarity: Number(s.toFixed(3)),
      tier,
      family: null,
      method: 'embedding',
    }
  }

  /** Expand a skill to include equivalents (for keyword matching augmentation). */
  expandSkill(skill) {
    if (!skill) return []
    const lower = skill.toLowerCase().trim()
    for (const eq of SKILL_EQUIVALENCES) {
      const all = [eq.canonical, ...eq.aliases]
      if (all.some(a => a.toLowerCase() === lower)) return all
    }
    return [skill]
  }

  /**
   * Semantic skill match: given a JD skill list and a resume skill list, find:
   * - lexical_matches  (exact or alias)
   * - semantic_matches (embedding-based near-matches with similarity score)
   * - true_missing     (skills the resume has no equivalent for)
   */
  async matchSkills({ resumeSkills = [], resumeText = '', jdSkills = [] }) {
    const jd = jdSkills.filter(Boolean).slice(0, 40)
    const rs = [...new Set([...resumeSkills, ...(resumeText ? this._extractQuickSkills(resumeText) : [])])].filter(Boolean).slice(0, 60)

    const lexicalMatches = []
    const remainingJd = []
    const remainingRs = new Set(rs.map(s => s.toLowerCase()))

    for (const jSkill of jd) {
      const expansions = this.expandSkill(jSkill).map(x => x.toLowerCase())
      const hit = rs.find(r => expansions.includes(r.toLowerCase()))
      if (hit) { lexicalMatches.push({ jd_skill: jSkill, resume_skill: hit, method: 'alias' }); remainingRs.delete(hit.toLowerCase()) }
      else remainingJd.push(jSkill)
    }

    // Embedding-based match for remaining JD skills
    const semanticMatches = []
    const trulyMissing = []
    let semanticRan = false // the embeddings really came back (work_done, see services/gating/work-flag.js); down = a lexical-only answer
    if (remainingJd.length && remainingRs.size) {
      const jdVecs = await embeddingsService.embedMany(remainingJd)
      const rsArr = Array.from(remainingRs)
      const rsVecs = await embeddingsService.embedMany(rsArr)
      semanticRan = jdVecs.some(Boolean) && rsVecs.some(Boolean)
      remainingJd.forEach((jSkill, i) => {
        const qv = jdVecs[i]; if (!qv) { trulyMissing.push(jSkill); return }
        let best = { sim: 0, r: null }
        rsArr.forEach((rSkill, j) => {
          const rv = rsVecs[j]; if (!rv) return
          const s = cosine(qv, rv)
          if (s > best.sim) best = { sim: s, r: rSkill }
        })
        if (best.sim >= SIMILARITY_THRESHOLDS.strong_related) {
          semanticMatches.push({ jd_skill: jSkill, resume_skill: best.r, similarity: Number(best.sim.toFixed(3)), tier: best.sim >= SIMILARITY_THRESHOLDS.equivalent ? 'equivalent' : 'related' })
        } else {
          trulyMissing.push(jSkill)
        }
      })
    } else {
      trulyMissing.push(...remainingJd)
    }

    const totalJd = jd.length || 1
    const coverage = ((lexicalMatches.length + semanticMatches.length) / totalJd) * 100
    return workDone({
      lexical_matches: lexicalMatches,
      semantic_matches: semanticMatches,
      true_missing: trulyMissing,
      coverage_score: Math.round(coverage),
      summary: {
        exact: lexicalMatches.length,
        semantic: semanticMatches.length,
        missing: trulyMissing.length,
        jd_total: jd.length,
      },
    }, semanticRan)
  }

  /**
   * Compute a semantic role-fit % between the resume text (or job history) and a target role/JD.
   */
  async computeRoleFit({ resumeText = '', jobTitle = '', jobDescription = '' }) {
    if (!resumeText) return { role_fit_score: 0, method: 'no_resume' }
    const target = jobDescription?.trim() ? `${jobTitle}\n\n${jobDescription}`.slice(0, 4000) : jobTitle
    if (!target) return { role_fit_score: 0, method: 'no_target' }
    const [a, b] = await embeddingsService.embedMany([resumeText.slice(0, 6000), target])
    if (!a || !b) return { role_fit_score: 0, method: 'embedding_failed' }
    const s = cosine(a, b)
    // Map cosine (typically 0.4-0.9 for near matches) to a 0-100 score with tuned curve
    const norm = Math.max(0, Math.min(1, (s - 0.35) / 0.5))
    return { role_fit_score: Math.round(norm * 100), raw_similarity: Number(s.toFixed(3)), method: 'embedding' }
  }

  /** Full semantic analysis package — the new brain the ATS service will consume. */
  async analyze({ resumeText = '', resumeSkills = [], jobTitle = '', jobDescription = '', currentTitle = null }) {
    const [roleFit, skillMatch, roleMatch] = await Promise.all([
      this.computeRoleFit({ resumeText, jobTitle, jobDescription }),
      this.matchSkills({ resumeSkills, resumeText, jdSkills: this._extractJdSkills(jobDescription) }),
      currentTitle && jobTitle ? this.matchRole(currentTitle, jobTitle) : Promise.resolve(null),
    ])
    return {
      role_fit: roleFit,
      skill_match: skillMatch,
      role_equivalency: roleMatch,
      // Composite semantic ATS score = 60% skill coverage + 40% role fit
      semantic_ats_score: Math.round((skillMatch.coverage_score * 0.6) + (roleFit.role_fit_score * 0.4)),
      generated_at: new Date().toISOString(),
    }
  }

  // --- helpers ---
  _extractQuickSkills(text) {
    // Extract skill-like tokens (proper nouns / tech). Rough heuristic only.
    const set = new Set()
    const patterns = [
      /\b(React|Vue|Angular|Next\.js|Node\.js|Express|Django|Flask|FastAPI|Rails|Spring|\.NET|Kotlin|Swift|Objective-C)\b/g,
      /\b(Python|JavaScript|TypeScript|Java|Go|Golang|Rust|C\+\+|C#|Ruby|PHP|Scala|R)\b/g,
      /\b(AWS|Azure|GCP|Google Cloud|Kubernetes|Docker|Terraform|Ansible|Jenkins|CircleCI|GitHub Actions)\b/g,
      /\b(PostgreSQL|MySQL|MongoDB|Redis|DynamoDB|Cassandra|Snowflake|BigQuery|Redshift|Kafka)\b/g,
      /\b(TensorFlow|PyTorch|scikit-learn|Pandas|NumPy|Spark|Hadoop|Airflow|dbt)\b/g,
      /\b(Figma|Sketch|Adobe XD|Illustrator|Photoshop|Miro|Notion|Jira|Confluence|Asana|Salesforce|HubSpot)\b/g,
      /\b(Agile|Scrum|Kanban|OKRs|A\/B Testing|SEO|SEM|GTM|CRM|ERP)\b/g,
    ]
    patterns.forEach(re => { let m; while ((m = re.exec(text)) !== null) set.add(m[0]) })
    return Array.from(set)
  }

  _extractJdSkills(jd = '') {
    if (!jd) return []
    return this._extractQuickSkills(jd)
  }
}

export const semanticAtsService = new SemanticAtsService()
