"""Read-only inventory of known learner-data layers; never opens or changes databases."""
import argparse
import json
import stat
import sys
from pathlib import Path
from scripts.backup_progress import DATABASES, PROJECTION

SCENARIOS=('water-at-class','cafe-permission','station-route','introductions','route-to-museum','meeting-time','wrong-drink','reschedule-appointment','address-procedure')
LISTENING_KEYS=(
 'nihongo-listening-situation-v1','nihongo-listening-self-assessment-v1','nihongo-listening-origin-v1',
 'nihongo-listening-irodori-detail-v1','nihongo-listening-irodori-name-v1','nihongo-listening-irodori-indonesia-v1',
 'nihongo-listening-irodori-brazil-v1','nihongo-listening-irodori-sequence-v1',
 'nihongo-listening-dialogue-first-v1','nihongo-listening-dialogue-second-v1','nihongo-listening-dialogue-situation-v1',
 'nihongo-listening-route-topic-v1','nihongo-listening-route-next-v1','nihongo-listening-route-later-v1',
 'nihongo-listening-detail-v1')

def _metadata(path):
 try: info=path.lstat()
 except FileNotFoundError:return {'state':'absent'}
 except OSError:return {'state':'unavailable'}
 attrs=getattr(info,'st_file_attributes',0)
 if stat.S_ISLNK(info.st_mode) or attrs & 1024:return {'state':'link_or_reparse_point'}
 if not stat.S_ISREG(info.st_mode):return {'state':'not_regular_file'}
 return {'state':'present','size_bytes':info.st_size,'mode_octal':format(stat.S_IMODE(info.st_mode),'04o')}

def _dialogue_keys():
 result=[]
 for scenario in SCENARIOS:
  if scenario=='water-at-class':result.extend(['nihongo-dialogue-session-v1','nihongo-dialogue-pending-v1'])
  else:result.extend([f'nihongo-dialogue-session-{scenario}-v1',f'nihongo-dialogue-pending-{scenario}-v1'])
 return result

def inventory(data_dir):
 root=Path(data_dir)
 try: info=root.lstat()
 except OSError as error: raise ValueError('Папка данных недоступна') from error
 if not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode) or getattr(info,'st_file_attributes',0)&1024:raise ValueError('Нужна обычная папка данных')
 databases=[]
 for name in DATABASES:
  databases.append({'id':name,'file':_metadata(root/name),'sidecars':{suffix:_metadata(root/(name+suffix)) for suffix in ('-wal','-shm','-journal')},'recovery':'server_progress_backup'})
 files=[{'id':PROJECTION,'file':_metadata(root/PROJECTION),'recovery':'server_progress_backup_or_anki_portable'},
        {'id':'apkg-staging.sqlite','file':_metadata(root/'apkg-staging.sqlite'),'sidecars':{suffix:_metadata(root/('apkg-staging.sqlite'+suffix)) for suffix in ('-wal','-shm','-journal')},'recovery':'source_reimport_not_in_server_backup'}]
 browser=[
  {'id':'pilot_and_cards','storage':['localStorage:nihongo-offline-pilot-v1','indexedDB:nihongo-offline-attempts','indexedDB:nihongo-offline-reviews'],'recovery':'settings_offline_data','scope':'Пробный урок, выбранные карточки, ожидающие и отклонённые ответы/оценки.'},
  {'id':'course','storage':['localStorage:nihongo-offline-course-v1'],'recovery':'settings_course_backup','scope':'Сохранённые уроки курса и их ожидающие или отклонённые ответы.'},
  {'id':'chapter_practice','storage':['localStorage:nihongo-offline-chapter-practice-v1'],'recovery':'settings_practice_backup','scope':'Задания, подсказки и ожидающие или отклонённые ответы практики глав.'},
  {'id':'listening','storage':['localStorage:'+key for key in LISTENING_KEYS],'recovery':'settings_listening_backup','scope':'Сохранённые ответы и самооценка, без аудиозаписей.'},
  {'id':'dialogue_pointers','storage':['localStorage:'+key for key in _dialogue_keys()],'recovery':'settings_dialogue_backup','scope':'Указатели текущих диалогов и неподтверждённые ответы; история находится в dialogue.sqlite.'},
  {'id':'kana_kanji_pending','storage':['localStorage:nihongo-kana-pending-v1','localStorage:nihongo-kanji-pending-v1'],'recovery':'settings_browser_transfer_v2','scope':'Неподтверждённые попытки; восстановленные ответы ждут ручного повтора. Серверные результаты хранятся отдельно.'},
  {'id':'tab_retries','storage':['sessionStorage:review-pending','sessionStorage:nihongo-practice-<task-id>'],'recovery':'not_in_settings_backup','scope':'Временные состояния повторной отправки в конкретной вкладке.'},
  {'id':'memory_only','storage':['in_memory:lesson.retries','in_memory:reading.retries','in_memory:writing.retries'],'recovery':'not_in_settings_backup','scope':'Временные состояния вкладки, исчезают при закрытии; наличие не определено.'},
 ]
 return {'format':'nihongo-data-inventory','version':1,'mode':'read_only_metadata','server_databases':databases,'derived_files':files,
  'browser':{'availability':'not_observed','layers':browser,'scope':'Данные принадлежат конкретному origin и профилю браузера; эта команда не читает и не удаляет их.'},
  'recovery_methods':{
   'server_progress_backup':'python -m scripts.backup_progress backup/restore: выбранные имеющиеся серверные базы и проекция; проверить восстановление отдельно.',
   'anki_portable':'python -m scripts.backup_anki_portable backup/verify/restore: исходный проверенный APKG и отдельная база повторений; FSRS не встраивается в APKG.',
   'source_reimport_not_in_server_backup':'Staging не входит в обычную серверную копию; исходный APKG нужен для повторного импорта. Оригинал APKG находится вне области этой проверки.',
   'server_progress_backup_or_anki_portable':'Проекция включается в серверную копию; переносимая копия Anki принимает её после полной сверки с источником.',
   'settings_offline_data':'Настройки → Скачать автономные данные; серверные базы не включены.',
   'settings_course_backup':'Настройки → Скачать уроки курса и ответы; серверные базы не включены.',
   'settings_practice_backup':'Настройки → Скачать практику глав; серверные базы не включены.',
   'settings_listening_backup':'Настройки → Скачать результаты аудирования; аудиозаписи не включены.',
   'settings_dialogue_backup':'Настройки → Скачать указатели диалогов; история находится в серверной базе.',
   'settings_browser_transfer_v2':'Настройки → общий файл браузера версии 2 → подготовить и добавить ответы каны и кандзи.',
   'not_in_settings_backup':'Этот слой не входит в копии настроек; до закрытия вкладки или очистки хранилища проверьте неподтверждённые операции.',
  },
  'limitations':['Наличие файла не проверяет его содержимое, целостность или восстановимость.','Sidecar указывает только на наличие файла, а не на активность сервера или согласованность снимка.','Биты режима не описывают ACL Windows и не подтверждают фактические права доступа.','Нет остановки сервера/вкладок, эксклюзивной блокировки, перемещения или удаления данных.','Другие локальные и импортированные материалы не сканируются.']}

def main(argv=None):
 parser=argparse.ArgumentParser(description='Только чтение: инвентарь известных слоёв данных. Ничего не перемещает и не удаляет.')
 parser.add_argument('--data',required=True,help='Папка данных локального сервера')
 args=parser.parse_args(argv)
 try:result=inventory(args.data)
 except (OSError,ValueError) as error:print(f'Ошибка: {error}',file=sys.stderr);return 1
 if hasattr(sys.stdout,'reconfigure'):sys.stdout.reconfigure(encoding='utf-8')
 print(json.dumps(result,ensure_ascii=False,indent=2));return 0

if __name__=='__main__':raise SystemExit(main())
