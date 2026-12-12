import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadCourse } from '../lib/course.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadCoverageExternalPractice } from '../lib/coverage-external-practice.mjs';
import { loadFoundations, loadTransfers } from '../lib/foundations-course.mjs';
import { loadLessonRoutes } from '../lib/lesson-routes.mjs';
import { loadRecoveryEditions, recoveryTextFiles, recoveryVoiceFiles } from '../lib/recovery-editions.mjs';
import { loadRecoveryTransfers, recoveryTransferFiles } from '../lib/recovery-transfer.mjs';
import { loadSenseiCafe } from '../lib/sensei-cafe.mjs';
import { loadSenseiConversation } from '../lib/sensei-conversation.mjs';
import { loadSenseiConversationVoices } from '../lib/sensei-conversation-voices.mjs';
import { loadSenseiClarificationAudio } from '../lib/sensei-clarification-audio.mjs';
import { loadSenseiPhraseParts } from '../lib/sensei-phrase-parts.mjs';
import { loadSenseiPronunciation } from '../lib/sensei-pronunciation.mjs';
import { loadSenseiMeeting } from '../lib/sensei-meeting.mjs';
import {
  loadSenseiColloquial, loadSenseiComprehension, loadSenseiDictation, loadSenseiListening, loadSenseiListeningTranslations,
  loadSenseiNoise, loadSenseiRetell,
} from '../lib/sensei-listening.mjs';
import { loadPhonetics } from '../lib/phonetics-content.mjs';
import { loadGlossaryAudio, openCourseGlossary } from '../lib/course-glossary.mjs';
import { loadGlossaryAccent } from '../lib/glossary-accent.mjs';
import { loadRecoveryGlossary } from '../lib/glossary-recovery.mjs';
import { loadGlossaryRelations } from '../lib/glossary-relations.mjs';
import { loadLibraryGrammar } from '../lib/library-grammar.mjs';
import { loadLibraryReadingPractice } from '../lib/library-reading-practice.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const target = resolve(process.argv[2] ?? join(root, 'dist'));
const files = [
  'package.json', 'package-lock.json', 'server.mjs', 'Caddyfile.sqlite-lan', 'HOSTING.md',
  'MINNA_RECOVERY.md', 'SOURCES.md', 'TESTING.md',
  'lib/course.mjs', 'lib/progress.mjs', 'lib/progress-state.mjs', 'lib/answer-drafts.mjs', 'lib/answer-format.mjs', 'lib/answer-assessments.mjs',
  'lib/course-assessment.mjs', 'lib/course-coverage.mjs', 'lib/source-registry.mjs', 'knowledge/sources.json', 'knowledge/coverage.json',
  'knowledge/glossary-audio.json', 'knowledge/glossary-accent.json', 'lib/glossary-accent.mjs',
  'knowledge/glossary-recovery.json', 'lib/glossary-recovery.mjs',
  'knowledge/glossary-relations.json', 'lib/glossary-relations.mjs',
  'knowledge/library-grammar.json', 'knowledge/reference-docx-coverage.json', 'lib/library-grammar.mjs',
  'knowledge/library-reading-practice.json', 'lib/library-reading-practice.mjs', 'lib/library-questions.mjs', 'lib/library-audio.mjs',
  'knowledge/unidic-cwj-BSD.txt', 'knowledge/unidic-cwj-COPYING.txt', 'knowledge/unidic-cwj-README.md',
  'lib/coverage-external-practice.mjs', 'knowledge/external-practice.json',
  'lib/skill-progress.mjs', 'lib/study-activity.mjs', 'lib/study-pace.mjs', 'lib/n5-workload.mjs',
  'lib/foundations-course.mjs', 'knowledge/foundations.json', 'knowledge/transfers.json',
  'lib/lesson-route-flow.mjs', 'lib/lesson-routes.mjs', 'lib/lesson-route-progress.mjs', 'knowledge/lesson-routes.json',
  'lib/recovery-bank.mjs', 'lib/recovery-flow.mjs', 'lib/recovery-progress.mjs', 'lib/lesson-audio.mjs', 'lib/recovery-editions.mjs',
  'lib/recovery-next-step.mjs',
  ...recoveryTextFiles.map(file => 'knowledge/' + file),
  ...recoveryVoiceFiles.map(file => 'knowledge/' + file),
  'lib/recovery-speaking.mjs',
  'lib/recovery-practice.mjs', 'lib/recovery-practice-progress.mjs',
  'lib/recovery-transfer.mjs', 'lib/recovery-transfer-progress.mjs',
  ...recoveryTransferFiles.map(file => 'knowledge/' + file),
  'lib/recovery-prerequisites.mjs', 'knowledge/recovery-prerequisites.json',
  'lib/sensei-cafe.mjs', 'lib/sensei-cafe-progress.mjs', 'lib/sensei-listening.mjs', 'lib/sensei-voice.mjs', 'lib/speech-observations.mjs',
  'lib/sensei-listening-plan.mjs',
  'lib/sensei-voice-stream.mjs', 'lib/sensei-voice-language.mjs',
  'lib/sensei-preferences.mjs', 'lib/sensei-workspace.mjs', 'lib/sensei-repair.mjs', 'lib/sensei-repair-progress.mjs',
  'knowledge/sensei-cafe.json', 'knowledge/sensei-listening.json', 'knowledge/sensei-dictation.json', 'knowledge/sensei-comprehension.json',
  'knowledge/sensei-retell.json', 'knowledge/sensei-colloquial.json', 'knowledge/sensei-listening-translations.json',
  'knowledge/sensei-noise.json',
  'lib/sensei-conversation.mjs', 'lib/sensei-conversation-progress.mjs', 'lib/sensei-conversation-hints.mjs', 'lib/sensei-assessment.mjs',
  'knowledge/sensei-conversation.json',
  'lib/sensei-conversation-voices.mjs', 'lib/sensei-free-order.mjs', 'lib/sensei-conversation-review.mjs',
  'lib/sensei-clarification-audio.mjs', 'knowledge/sensei-clarification-audio.json',
  'lib/sensei-phrase-parts.mjs', 'knowledge/sensei-phrase-parts.json',
  'lib/sensei-pronunciation.mjs', 'knowledge/sensei-pronunciation.json',
  'lib/sensei-conversation-transfer.mjs', 'lib/sensei-meeting.mjs', 'knowledge/sensei-meeting.json',
  'knowledge/sensei-conversation-voices.json',
  'knowledge/phonetics.json', 'lib/phonetics-content.mjs', 'lib/phonetics-playback.mjs',
  'lib/phonetics.mjs', 'lib/phonetics-echo.mjs', 'lib/phonetics-pitch.mjs',
  'knowledge/recovery-practice-basics.json', 'knowledge/recovery-practice-advanced.json',
  'lib/course-glossary.mjs', 'lib/anki-glossary.mjs',
  'lib/knowledge-extract.mjs', 'lib/knowledge-store.mjs', 'lib/knowledge-personal-lessons.mjs', 'lib/knowledge-readings.mjs', 'scripts/knowledge.mjs',
  'lib/library-search.mjs',
  'lib/knowledge-docx.mjs', 'scripts/knowledge_extract_docx.py',
  'lib/cards.mjs', 'lib/card-editor.mjs', 'lib/card-collections.mjs', 'lib/card-candidates.mjs',
  'lib/fsrs.mjs', 'lib/postgres-progress.mjs', 'lib/study-plan.mjs',
  'lib/tutor.mjs', 'lib/tutor-ledger.mjs', 'lib/postgres-tutor-ledger.mjs',
  'lib/profile.mjs', 'lib/backup.mjs', 'lib/schema.mjs', 'lib/anki-activation.mjs', 'scripts/progress.mjs',
  'scripts/anki-activate.mjs', 'scripts/anki_project.py', 'scripts/anki_inspect.py',
  'lib/anki-export.mjs', 'scripts/anki-export.mjs', 'scripts/anki_write_apkg.py',
  'lib/anki-memory.mjs', 'lib/anki-schedule.mjs', 'scripts/anki-memory.mjs',
  'scripts/anki-projection.mjs', 'scripts/anki_memory_projection.py',
  'scripts/anki_stage.py', 'scripts/anki_stage_store.py',
  'scripts/anki_archive.py', 'scripts/anki_collection.py',
  'scripts/anki_media.py', 'scripts/anki_proto.py', 'scripts/anki-zstd.mjs',
  'public/index.html', 'public/style.css', 'public/app.js', 'public/mark.svg', 'public/course.json',
  'public/offline-store.js', 'public/personal-lessons.js', 'public/lesson-route.js', 'public/answer-draft.js', 'public/answer-assessment.js', 'public/study-focus.js', 'public/recovery.js',
  'public/library-reading-guide.js',
  'public/answer-timer.js', 'public/card-format.js', 'public/card-collection-view.js',
  'public/recovery-audio.js', 'public/recovery-practice.js', 'public/sensei-cafe.js', 'public/sensei-listening.js',
  'public/sensei-voice.js', 'public/sensei-conversation.js', 'public/phonetics.js', 'public/speech-observations.js', 'public/sw.js',
  'public/sensei-workspace.js', 'public/sensei-repair.js', 'public/sensei-session.js',
  'public/sensei-stream.js', 'public/sensei-stream-capture.js', 'public/sensei-stream-worklet.js', 'public/sensei-voice-controls.js',
];
const course = loadCourse(join(root, 'public/course.json'));
const registry = loadSourceRegistry(join(root, 'knowledge/sources.json'));
const assessmentSources = verifyCourseAssessment(course, registry);
const coverage = loadCourseCoverage(join(root, 'knowledge/coverage.json'), course, assessmentSources);
const libraryGrammar = loadLibraryGrammar(join(root, 'knowledge/library-grammar.json'),
  join(root, 'knowledge/reference-docx-coverage.json'), coverage, registry);
loadLibraryReadingPractice(join(root, 'knowledge/library-reading-practice.json'), libraryGrammar, registry);
loadCoverageExternalPractice(join(root, 'knowledge/external-practice.json'), coverage);
loadFoundations(join(root, 'knowledge/foundations.json'), registry);
loadTransfers(join(root, 'knowledge/transfers.json'), registry, course);
loadLessonRoutes(join(root, 'knowledge/lesson-routes.json'), course, registry);
const { assets: recoveryAudio, current: recoveryBank, practice: recoveryPractice } =
  loadRecoveryEditions(join(root, 'knowledge'), coverage, registry);
loadRecoveryTransfers(join(root, 'knowledge'), registry, recoveryBank, recoveryPractice);
const cafe = loadSenseiCafe(join(root, 'knowledge/sensei-cafe.json'), course, registry);
const listening = loadSenseiListening(join(root, 'knowledge/sensei-listening.json'), cafe, registry, join(root, 'public/audio'));
const dictation = loadSenseiDictation(join(root, 'knowledge/sensei-dictation.json'), registry, join(root, 'public/audio'));
loadSenseiListeningTranslations(join(root, 'knowledge/sensei-listening-translations.json'), [listening, dictation], registry);
const comprehension = loadSenseiComprehension(join(root, 'knowledge/sensei-comprehension.json'), registry, join(root, 'public/audio'));
const retell = loadSenseiRetell(join(root, 'knowledge/sensei-retell.json'), registry, join(root, 'public/audio'));
const colloquial = loadSenseiColloquial(join(root, 'knowledge/sensei-colloquial.json'), registry, join(root, 'public/audio'));
const noise = loadSenseiNoise(join(root, 'knowledge/sensei-noise.json'), registry, join(root, 'public/audio'));
const conversation = loadSenseiConversation(join(root, 'knowledge/sensei-conversation.json'),
  cafe, listening, registry, join(root, 'public/audio'));
const conversationVoices = loadSenseiConversationVoices(join(root, 'knowledge/sensei-conversation-voices.json'),
  conversation, registry, join(root, 'public/audio'));
const clarificationAudio = loadSenseiClarificationAudio(join(root, 'knowledge/sensei-clarification-audio.json'),
  registry, join(root, 'public/audio'));
const meeting = loadSenseiMeeting(join(root, 'knowledge/sensei-meeting.json'), registry, join(root, 'public/audio'));
const phraseParts = loadSenseiPhraseParts(join(root, 'knowledge/sensei-phrase-parts.json'), registry,
  { conversation, conversationVoices, meeting, clarificationAudio }, join(root, 'public/audio'));
const phonetics = loadPhonetics(join(root, 'knowledge/phonetics.json'), registry, join(root, 'public/audio'));
const senseiPronunciation = loadSenseiPronunciation(join(root, 'knowledge/sensei-pronunciation.json'), registry, join(root, 'public/audio'));
const glossary = openCourseGlossary(course, [conversation, meeting]);
const glossaryAudio = loadGlossaryAudio(join(root, 'knowledge/glossary-audio.json'), join(root, 'public/audio'), course, glossary, registry);
loadGlossaryAccent(join(root, 'knowledge/glossary-accent.json'), registry, glossary, phonetics);
const recoveryGlossary = loadRecoveryGlossary(join(root, 'knowledge/glossary-recovery.json'), recoveryPractice, registry);
loadGlossaryRelations(join(root, 'knowledge/glossary-relations.json'), registry, [glossary, recoveryGlossary.lookup]);
for (const file of [...listening.assets.keys(), ...dictation.assets.keys(), ...comprehension.assets.keys(), ...retell.assets.keys(),
  ...colloquial.assets.keys(), ...noise.assets.keys(),
  ...conversation.assets.keys(), ...conversationVoices.assets.keys(),
  ...meeting.assets.keys(), ...clarificationAudio.assets.keys(), ...phraseParts.assets.keys(), ...recoveryAudio.keys(),
  ...phonetics.assets.keys(), ...senseiPronunciation.assets.keys(), ...glossaryAudio.assets.keys()]) {
  files.push('public/audio/' + file);
}
if (course.lessons.length < 3) throw new Error('В релизе должно быть не менее трёх уроков.');
if (root === target) throw new Error('Выберите отдельную папку сборки.');
for (const file of files) {
  const destination = join(target, file);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(join(root, file), destination);
}
const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
for (const [path, dependency] of Object.entries(packages)) {
  if (!path.startsWith('node_modules/') || dependency.dev) continue;
  const source = join(root, path);
  const manifest = join(source, 'package.json');
  if (!existsSync(manifest) && dependency.optional) continue;
  if (!existsSync(manifest) || JSON.parse(readFileSync(manifest, 'utf8')).version !== dependency.version) {
    throw new Error('Требуется установка зависимостей по lockfile: npm ci.');
  }
  cpSync(source, join(target, path), { recursive: true });
}
copyFileSync(join(root, 'RELEASE.md'), join(target, 'README.md'));
console.log('Готова локальная сборка: ' + target);
