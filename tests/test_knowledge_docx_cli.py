import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
OOXML = 'http://schemas.openxmlformats.org/'


def write_docx(path):
    with ZipFile(path, 'w') as package:
        package.writestr('[Content_Types].xml', (
            f'<Types xmlns="{OOXML}package/2006/content-types">'
            '<Override PartName="/word/document.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
            '</Types>'
        ))
        package.writestr('_rels/.rels', (
            f'<Relationships xmlns="{OOXML}package/2006/relationships">'
            f'<Relationship Id="rId1" Type="{OOXML}officeDocument/2006/relationships/officeDocument" '
            'Target="word/document.xml"/>'
            '</Relationships>'
        ))
        package.writestr('word/document.xml', (
            f'<w:document xmlns:w="{OOXML}wordprocessingml/2006/main"><w:body>'
            '<w:p><w:r><w:t>日本語の例</w:t></w:r></w:p><w:p/>'
            '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>表の文</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
            '</w:body></w:document>'
        ))


class KnowledgeDocxCliTest(unittest.TestCase):
    def test_release_docx_review_and_restore(self):
        with TemporaryDirectory(prefix='nihongo-docx-cli-') as folder:
            workspace = Path(folder)
            release = workspace / 'release'
            profile = workspace / 'profile'
            restored = workspace / 'restored'
            backup = workspace / 'backup'
            source = workspace / 'Учебный пример.docx'
            write_docx(source)
            original = source.read_bytes()
            subprocess.run(['node', ROOT / 'scripts/build.mjs', release], cwd=ROOT, check=True,
                           capture_output=True, timeout=30)

            def invoke(*args, expected=0, python=sys.executable, data=profile):
                result = subprocess.run(
                    ['node', '--disable-warning=ExperimentalWarning', release / 'scripts/knowledge.mjs', *args],
                    cwd=release, capture_output=True, encoding='utf-8', timeout=40,
                    env={**os.environ, 'NIHONGO_DATA_DIR': str(data), 'NIHONGO_PYTHON': str(python)},
                )
                self.assertEqual(result.returncode, expected, result.stderr)
                return json.loads(result.stdout if expected == 0 else result.stderr)

            formats = invoke('formats')['formats']
            self.assertEqual(formats['docx'], 'supported')
            self.assertEqual(formats['pdf'], 'unsupported')
            staged = invoke('stage', str(source))
            source_id, job_id = staged['sourceId'], staged['jobId']
            self.assertEqual(invoke('inspect', source_id, expected=1)['error'], 'source_state_conflict')

            first = invoke('work', python=workspace / 'missing-python.exe')
            self.assertEqual(first['report']['status'], 'unsupported')
            self.assertEqual(first['report']['issues'], [{'code': 'docx_python_missing'}])
            self.assertEqual(invoke('retry', job_id)['status'], 'queued')
            work = invoke('work')
            self.assertEqual(work['jobId'], job_id)
            self.assertEqual(work['report']['extractorVersion'], 'knowledge-docx-v1')
            self.assertEqual(work['report']['fragmentCount'], 2)
            inspection = invoke('inspect', source_id)
            self.assertEqual([(fragment['text'], fragment['position']) for fragment in inspection['fragments']], [
                ('日本語の例', {'kind': 'docx-paragraph', 'index': 1}),
                ('表の文', {'kind': 'docx-paragraph', 'index': 3}),
            ])
            token = inspection['reviewToken']
            evidence = 'Синтетический DOCX. Текст и права на локальное использование проверены.'
            reviewed = invoke('review', source_id, token, evidence)
            self.assertEqual((reviewed['status'], reviewed['rights']), ('reviewed', 'local'))
            self.assertTrue(invoke('review', source_id, token, evidence)['alreadyReviewed'])
            table_fragment = inspection['fragments'][1]
            exercise_file = workspace / 'exercise.json'
            exercise_file.write_text(json.dumps({
                'sourceId': source_id,
                'fragmentSha256': table_fragment['sha256'],
                'position': table_fragment['position'],
                'question': 'Где находится фраза 表の文?',
                'options': ['В таблице', 'В заголовке'],
                'expected': 'В таблице',
                'explanation': '表 означает «таблица».',
            }, ensure_ascii=False), encoding='utf-8-sig')
            exercise = invoke('exercise-import', str(exercise_file))
            self.assertEqual(exercise['status'], 'imported')
            chapter_file = workspace / 'chapter.json'
            chapter_file.write_text(json.dumps({
                'sourceId': source_id,
                'fragmentSha256': table_fragment['sha256'],
                'position': table_fragment['position'],
                'topicId': 'introductions',
                'skillId': 'reading',
                'chapterTitle': 'Авторская глава',
                'attribution': 'Авторский синтетический DOCX.',
            }, ensure_ascii=False), encoding='utf-8-sig')
            chapter = invoke('coverage-import', str(chapter_file))
            self.assertEqual(chapter['status'], 'imported')
            self.assertEqual(invoke('backup', str(backup))['status'], 'backed_up')
            self.assertEqual(invoke('restore', str(backup), str(restored))['status'], 'restored')
            self.assertEqual(invoke('list', data=restored), invoke('list'))
            self.assertFalse((restored / 'progress.sqlite').exists())
            completed = subprocess.run([
                'node', '--disable-warning=ExperimentalWarning', '--input-type=module', '--eval', """
                    import { randomUUID } from 'node:crypto';
                    import { openKnowledgeStore } from './lib/knowledge-store.mjs';
                    const [, filename, sourceId] = process.argv;
                    const store = openKnowledgeStore(filename);
                    try {
                      const [exercise] = store.practiceExercises(sourceId).exercises;
                      const answer = store.checkPracticeExercise({ exerciseId: exercise.id,
                        version: exercise.version, answer: exercise.options[0], requestId: randomUUID() });
                      const [chapter] = store.coverageLinks(new Map([['introductions', new Set(['reading'])]])).links;
                      process.stdout.write(JSON.stringify({ exercise, answer, chapter }));
                    } finally {
                      store.close();
                    }
                """, restored / 'knowledge.sqlite', source_id,
            ], cwd=release, check=True, capture_output=True, encoding='utf-8', timeout=30)
            solved = json.loads(completed.stdout)
            self.assertEqual(solved['exercise']['id'], exercise['exerciseId'])
            self.assertEqual(solved['exercise']['anchor']['offset'], 1)
            self.assertEqual(solved['exercise']['anchor']['position'], table_fragment['position'])
            self.assertTrue(solved['answer']['result']['correct'])
            self.assertEqual(solved['answer']['result']['source']['position'], table_fragment['position'])
            self.assertEqual(solved['chapter']['id'], chapter['linkId'])
            self.assertEqual(solved['chapter']['anchor']['offset'], 1)
            self.assertEqual(solved['chapter']['anchor']['position'], table_fragment['position'])
            self.assertEqual(solved['chapter']['source']['rights'], 'local')
            self.assertEqual(invoke('quarantine', source_id)['status'], 'quarantined')
            self.assertEqual(invoke('review', source_id, token, evidence, expected=1)['error'], 'source_state_conflict')
            inspected_again = invoke('inspect', source_id)
            self.assertNotEqual(inspected_again['reviewToken'], token)
            scope_file = workspace / 'chapter-review.json'
            scope = [{'chapterTitle': 'Фраза из таблицы', 'startParagraph': 3, 'endParagraph': 3}]
            scope_file.write_text(json.dumps({'evidence': evidence, 'chapters': scope}, ensure_ascii=False),
                                  encoding='utf-8-sig')
            scoped = invoke('review-chapters', source_id, inspected_again['reviewToken'], str(scope_file))
            self.assertEqual(scoped['scope'], scope)
            self.assertTrue(invoke('review-chapters', source_id, inspected_again['reviewToken'],
                                   str(scope_file))['alreadyReviewed'])
            visible = subprocess.run([
                'node', '--disable-warning=ExperimentalWarning', '--input-type=module', '--eval', """
                    import { openKnowledgeStore } from './lib/knowledge-store.mjs';
                    const [, filename, sourceId] = process.argv;
                    const store = openKnowledgeStore(filename);
                    try {
                      process.stdout.write(JSON.stringify(store.libraryOfflineSnapshot(sourceId).fragments));
                    } finally {
                      store.close();
                    }
                """, profile / 'knowledge.sqlite', source_id,
            ], cwd=release, check=True, capture_output=True, encoding='utf-8', timeout=30)
            self.assertEqual([(item['text'], item['position']) for item in json.loads(visible.stdout)],
                             [('表の文', {'kind': 'docx-paragraph', 'index': 3})])
            self.assertEqual(source.read_bytes(), original)


if __name__ == '__main__':
    unittest.main()
