import { join } from 'node:path';
import { loadCourse } from './course.mjs';
import { verifyCourseAssessment } from './course-assessment.mjs';
import { loadCourseCoverage } from './course-coverage.mjs';
import { loadCoverageExternalPractice } from './coverage-external-practice.mjs';
import { loadFoundations, loadFoundationsRoute, loadTransfers } from './foundations-course.mjs';
import { loadLessonRoutes } from './lesson-routes.mjs';
import { loadRecoveryEditions } from './recovery-editions.mjs';
import { loadRecoveryPracticeVariants } from './recovery-practice-variants.mjs';
import { loadRecoveryTransfers } from './recovery-transfer.mjs';
import { loadSenseiCafe } from './sensei-cafe.mjs';
import { loadSenseiConversation } from './sensei-conversation.mjs';
import { loadSenseiClarificationAudio } from './sensei-clarification-audio.mjs';
import { loadSenseiPhraseParts } from './sensei-phrase-parts.mjs';
import { loadSenseiPronunciation } from './sensei-pronunciation.mjs';
import { loadSenseiConversationVoices } from './sensei-conversation-voices.mjs';
import { loadSenseiMeeting } from './sensei-meeting.mjs';
import { loadSenseiColloquial, loadSenseiComprehension, loadSenseiDictation, loadSenseiListening, loadSenseiListeningTranslations, loadSenseiNoise, loadSenseiRetell } from './sensei-listening.mjs';
import { loadPhonetics } from './phonetics-content.mjs';
import { loadGlossaryAudio, openCourseGlossary, openCourseKanjiGlossary } from './course-glossary.mjs';
import { loadGlossaryAccent } from './glossary-accent.mjs';
import { loadRecoveryGlossary } from './glossary-recovery.mjs';
import { loadGlossaryRelations } from './glossary-relations.mjs';
import { loadLibraryGrammar } from './library-grammar.mjs';
import { loadLibraryReadingPractice } from './library-reading-practice.mjs';
import { loadSourceRegistry } from './source-registry.mjs';
import { loadLessonSound } from './lesson-pronunciation.mjs';
import { loadPractices } from './wishes-bank.mjs';

export function loadLearningContent(root) {
  const publicDir = join(root, 'public');
  const knowledgeDir = join(root, 'knowledge');
  const audioDir = join(publicDir, 'audio');
  const content = file => join(knowledgeDir, file);

  const course = loadCourse(join(publicDir, 'course.json'));
  const sourceRegistry = loadSourceRegistry(content('sources.json'));
  const practices = loadPractices(knowledgeDir, audioDir, sourceRegistry);
  const practiceAudioAssets = new Map();
  const help = [];
  for (const { assets, explanations } of practices.values()) {
    for (const [file, value] of assets) {
      if (practiceAudioAssets.has(file)) throw new Error('Повтор аудиофайла практики ' + file);
      practiceAudioAssets.set(file, value);
    }
    help.push(...Object.values(explanations));
  }
  const wishes = practices.get('n5-wishes-and-purpose');
  const requests = practices.get('n4-requests-help-and-actions');
  const assessmentSources = verifyCourseAssessment(course, sourceRegistry);
  const coverage = loadCourseCoverage(content('coverage.json'), course, assessmentSources);
  const libraryGrammar = loadLibraryGrammar(content('library-grammar.json'),
    content('reference-docx-coverage.json'), coverage, sourceRegistry);
  const libraryReadingPractice = loadLibraryReadingPractice(
    content('library-reading-practice.json'), libraryGrammar, sourceRegistry);
  const publishedCoverage = loadCoverageExternalPractice(content('external-practice.json'), coverage);
  const { current: recoveryBank, editions: recoveryEditions, practice: recoveryPractice,
    prerequisites: recoveryPrerequisites, assets: recoveryAudioAssets } =
    loadRecoveryEditions(knowledgeDir, coverage, sourceRegistry, audioDir);
  const recoveryVariants = loadRecoveryPracticeVariants(recoveryPractice);
  const recoveryTransfers = loadRecoveryTransfers(knowledgeDir,
    sourceRegistry, recoveryBank, recoveryPractice);
  const senseiCafe = loadSenseiCafe(content('sensei-cafe.json'), course, sourceRegistry);
  const senseiListening = loadSenseiListening(content('sensei-listening.json'),
    senseiCafe, sourceRegistry, audioDir);
  const senseiDictation = loadSenseiDictation(content('sensei-dictation.json'),
    sourceRegistry, audioDir);
  const listeningTranslations = loadSenseiListeningTranslations(content('sensei-listening-translations.json'),
    [senseiListening, senseiDictation], sourceRegistry);
  const senseiComprehension = loadSenseiComprehension(content('sensei-comprehension.json'),
    sourceRegistry, audioDir);
  const senseiRetell = loadSenseiRetell(content('sensei-retell.json'),
    sourceRegistry, audioDir);
  const senseiColloquial = loadSenseiColloquial(content('sensei-colloquial.json'),
    sourceRegistry, audioDir);
  const senseiNoise = loadSenseiNoise(content('sensei-noise.json'),
    sourceRegistry, audioDir);
  const senseiConversation = loadSenseiConversation(content('sensei-conversation.json'),
    senseiCafe, senseiListening, sourceRegistry, audioDir);
  const senseiMeeting = loadSenseiMeeting(content('sensei-meeting.json'), sourceRegistry, audioDir);
  const conversationVoices = loadSenseiConversationVoices(content('sensei-conversation-voices.json'),
    senseiConversation, sourceRegistry, audioDir);
  const clarificationAudio = loadSenseiClarificationAudio(content('sensei-clarification-audio.json'),
    sourceRegistry, audioDir);
  const phraseParts = loadSenseiPhraseParts(content('sensei-phrase-parts.json'), sourceRegistry,
    { conversation: senseiConversation, conversationVoices, meeting: senseiMeeting, clarificationAudio }, audioDir);
  const phonetics = loadPhonetics(content('phonetics.json'), sourceRegistry, audioDir);
  const senseiPronunciation = loadSenseiPronunciation(content('sensei-pronunciation.json'),
    sourceRegistry, audioDir);
  const foundations = loadFoundations(content('foundations.json'), sourceRegistry);
  const transferCourse = loadTransfers(content('transfers.json'), sourceRegistry, course);
  const lessonRoutes = loadLessonRoutes(content('lesson-routes.json'), course, sourceRegistry);
  const courseGlossary = openCourseGlossary(course, [senseiConversation, senseiMeeting]);
  const courseKanjiGlossary = openCourseKanjiGlossary(course, lessonRoutes);
  const glossaryAudio = loadGlossaryAudio(content('glossary-audio.json'),
    audioDir, course, courseGlossary, sourceRegistry);
  const foundationsRoute = loadFoundationsRoute(
    content('foundations-reading.json'), sourceRegistry, foundations, phonetics, glossaryAudio);
  const glossaryAccent = loadGlossaryAccent(content('glossary-accent.json'),
    sourceRegistry, courseGlossary, phonetics);
  const recoveryGlossary = loadRecoveryGlossary(content('glossary-recovery.json'),
    recoveryPractice, sourceRegistry);
  const glossaryRelations = loadGlossaryRelations(content('glossary-relations.json'),
    sourceRegistry, [courseGlossary, recoveryGlossary.lookup]);

  const lessonSound = loadLessonSound(knowledgeDir, audioDir, sourceRegistry,
    { course, lessonRoutes, recoveryPractice, help });
  return {
    course, sourceRegistry, lessonSound, assessmentSources, coverage, libraryGrammar, libraryReadingPractice,
    practices, practiceAudioAssets, help, wishes, requests,
    publishedCoverage, recoveryBank, recoveryEditions, recoveryPractice, recoveryVariants, recoveryPrerequisites,
    recoveryAudioAssets, recoveryTransfers, senseiCafe, senseiListening, senseiDictation,
    listeningTranslations, senseiComprehension, senseiRetell, senseiColloquial, senseiNoise,
    senseiConversation, senseiMeeting, conversationVoices, clarificationAudio, phraseParts, phonetics,
    senseiPronunciation, foundations, foundationsRoute, transferCourse, lessonRoutes, courseGlossary, courseKanjiGlossary,
    glossaryAudio, glossaryAccent, recoveryGlossary, glossaryRelations,
  };
}
