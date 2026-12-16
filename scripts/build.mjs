import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createBuildManifest, reserveBuildTarget } from '../lib/build-identity.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { recoveryTextFiles, recoveryVoiceFiles } from '../lib/recovery-editions.mjs';
import { recoveryKanaIndependentFile } from '../lib/recovery-kana-independent.mjs';
import { recoveryGuidedInputFile } from '../lib/recovery-practice.mjs';
import { recoveryTransferFiles } from '../lib/recovery-transfer.mjs';
import { lessonSoundFiles } from '../lib/lesson-pronunciation.mjs';
import { practiceFiles } from '../lib/wishes-bank.mjs';

const root = resolve(import.meta.dirname, '..');
const requestedTarget = resolve(process.argv[2] ?? join(root, 'dist'));
const files = [
  'package.json', 'package-lock.json', 'server.mjs', 'Caddyfile.sqlite-lan', 'HOSTING.md',
  'MINNA_RECOVERY.md', 'SOURCES.md', 'TESTING.md',
  'scripts/content-validate.mjs', 'scripts/verify-build.mjs', 'lib/learning-content.mjs', 'lib/build-identity.mjs',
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
  'lib/foundations-course.mjs', 'knowledge/foundations.json', 'knowledge/foundations-reading.json', 'knowledge/transfers.json',
  'lib/lesson-preparation.mjs', 'lib/course-preparation.mjs', 'lib/course-practice.mjs', 'public/lesson-preparation.js',
  'lib/lesson-pronunciation.mjs', 'public/lesson-pronunciation.js', 'public/lesson-sound.js',
  'public/audio/lesson-recordings.bin', ...lessonSoundFiles.map(file => 'knowledge/' + file),
  'lib/lesson-route-flow.mjs', 'lib/lesson-routes.mjs', 'lib/lesson-route-progress.mjs', 'knowledge/lesson-routes.json',
  'lib/recovery-prompt-history.mjs', 'lib/recovery-bank.mjs', 'lib/recovery-flow.mjs', 'lib/recovery-voice-delayed.mjs', 'lib/recovery-progress.mjs', 'lib/lesson-audio.mjs', 'lib/recovery-editions.mjs',
  'lib/recovery-next-step.mjs',
  ...recoveryTextFiles.map(file => 'knowledge/' + file),
  'lib/recovery-kana-independent.mjs', 'knowledge/' + recoveryKanaIndependentFile,
  ...recoveryVoiceFiles.map(file => 'knowledge/' + file),
  'lib/recovery-speaking.mjs',
  'lib/recovery-practice.mjs', 'lib/recovery-practice-progress.mjs',
  'lib/recovery-practice-variants.mjs',
  'lib/recovery-repair15.mjs', 'lib/recovery-repair16.mjs', 'lib/recovery-repair17.mjs',
  'lib/minna-sequence.mjs', 'lib/particle-practice.mjs', 'lib/particle-practice-progress.mjs',
  'lib/recovery-transfer.mjs', 'lib/recovery-transfer-progress.mjs',
  ...recoveryTransferFiles.map(file => 'knowledge/' + file),
  ...practiceFiles.map(file => 'knowledge/' + file),
  'lib/wishes.mjs', 'lib/wishes-progress.mjs', 'lib/wishes-bank.mjs', 'public/wishes.js', 'public/practice-topics.js',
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
  'knowledge/recovery-practice-basics.json', 'knowledge/recovery-practice-advanced.json', 'knowledge/' + recoveryGuidedInputFile,
  'lib/course-glossary.mjs', 'lib/anki-glossary.mjs',
  'lib/knowledge-extract.mjs', 'lib/knowledge-store.mjs', 'lib/knowledge-personal-lessons.mjs', 'lib/knowledge-readings.mjs', 'scripts/knowledge.mjs',
  'lib/library-search.mjs',
  'lib/knowledge-docx.mjs', 'scripts/knowledge_extract_docx.py',
  'lib/cards.mjs', 'lib/card-editor.mjs', 'lib/card-collections.mjs', 'lib/card-candidates.mjs',
  'lib/fsrs.mjs', 'lib/postgres-progress.mjs', 'lib/study-plan.mjs',
  'lib/tutor.mjs', 'lib/tutor-ledger.mjs', 'lib/postgres-tutor-ledger.mjs',
  'lib/tutor-shadow.mjs', 'lib/tutor-ollama.mjs', 'lib/tutor-supports.mjs',
  'lib/tutor-hybrid.mjs', 'lib/tutor-deepseek.mjs', 'lib/tutor-budget.mjs',
  'lib/profile.mjs', 'lib/backup.mjs', 'lib/schema.mjs', 'lib/anki-activation.mjs', 'scripts/progress.mjs',
  'scripts/anki-activate.mjs', 'scripts/anki_project.py', 'scripts/anki_inspect.py',
  'lib/anki-export.mjs', 'scripts/anki-export.mjs', 'scripts/anki_write_apkg.py',
  'lib/anki-memory.mjs', 'lib/anki-schedule.mjs', 'scripts/anki-memory.mjs',
  'scripts/anki-projection.mjs', 'scripts/anki_memory_projection.py',
  'scripts/anki_stage.py', 'scripts/anki_stage_store.py',
  'scripts/anki_archive.py', 'scripts/anki_collection.py',
  'scripts/anki_media.py', 'scripts/anki_proto.py', 'scripts/anki-zstd.mjs',
  'public/index.html', 'public/style.css', 'public/app.js', 'public/mark.svg', 'public/course.json',
  'public/tutor-hybrid.js', 'public/particle-practice.js',
  'public/offline-store.js', 'public/personal-lessons.js', 'public/lesson-route.js', 'public/answer-draft.js', 'public/answer-assessment.js', 'public/study-focus.js', 'public/recovery.js',
  'public/library-reading-guide.js',
  'public/answer-timer.js', 'public/card-format.js', 'public/card-collection-view.js',
  'public/recovery-audio.js', 'public/recovery-practice.js', 'public/sensei-cafe.js', 'public/sensei-listening.js',
  'public/sensei-voice.js', 'public/sensei-conversation.js', 'public/phonetics.js', 'public/speech-observations.js', 'public/sw.js',
  'public/sensei-workspace.js', 'public/sensei-repair.js', 'public/sensei-session.js',
  'public/sensei-stream.js', 'public/sensei-stream-capture.js', 'public/sensei-stream-worklet.js', 'public/sensei-voice-controls.js',
];
const {
  course, practiceAudioAssets, recoveryAudioAssets, senseiListening, senseiDictation, senseiComprehension, senseiRetell,
  senseiColloquial, senseiNoise, senseiConversation, conversationVoices, senseiMeeting,
  clarificationAudio, phraseParts, phonetics, senseiPronunciation, glossaryAudio,
} = loadLearningContent(root);
for (const file of [...senseiListening.assets.keys(), ...senseiDictation.assets.keys(), ...senseiComprehension.assets.keys(), ...senseiRetell.assets.keys(),
  ...senseiColloquial.assets.keys(), ...senseiNoise.assets.keys(),
  ...senseiConversation.assets.keys(), ...conversationVoices.assets.keys(),
  ...senseiMeeting.assets.keys(), ...clarificationAudio.assets.keys(), ...phraseParts.assets.keys(), ...recoveryAudioAssets.keys(),
  ...phonetics.assets.keys(), ...senseiPronunciation.assets.keys(), ...glossaryAudio.assets.keys(), ...practiceAudioAssets.keys()]) {
  files.push('public/audio/' + file);
}
if (course.lessons.length < 3) throw new Error('В релизе должно быть не менее трёх уроков.');
if (root === requestedTarget) throw new Error('Выберите отдельную папку сборки.');
const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const dependencies = [];
for (const [path, dependency] of Object.entries(packages)) {
  if (!path.startsWith('node_modules/') || dependency.dev) continue;
  const source = join(root, path);
  const manifest = join(source, 'package.json');
  if (!existsSync(manifest) && dependency.optional) continue;
  if (!existsSync(manifest) || JSON.parse(readFileSync(manifest, 'utf8')).version !== dependency.version) {
    throw new Error('Требуется установка зависимостей по lockfile: npm ci.');
  }
  dependencies.push(path);
}
const { target, manifestFd } = reserveBuildTarget(requestedTarget, { allowSibling: process.argv[2] === undefined });
try {
  for (const file of files) {
    const destination = join(target, file);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(root, file), destination);
  }
  for (const path of dependencies) {
    cpSync(join(root, path), join(target, path), { recursive: true });
  }
  copyFileSync(join(root, 'RELEASE.md'), join(target, 'README.md'));
  const manifest = createBuildManifest(target);
  writeFileSync(manifestFd, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Готова локальная сборка: ${target}`);
  console.log(`Версия ${manifest.version}, SHA-256 ${manifest.buildId}`);
} finally {
  closeSync(manifestFd);
}
