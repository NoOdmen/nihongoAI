"""Run one checkpoint unittest suite and report bounded, discovered test IDs."""

import fnmatch
import json
import os
from pathlib import Path
import re
import sys
import unittest


REPORT_PREFIX = 'NIHONGO_CHECKPOINT_UNITTEST '
MAX_FAILURE_IDS = 5
ID = re.compile(r'(test_[a-z0-9_]{1,91})\.([A-Za-z_][A-Za-z0-9_]{0,95})\.(test_[A-Za-z0-9_]{1,91})')


def discovered_ids(suite, directory, pattern):
    """Snapshot test identities before the runner can discard suite entries."""
    for test in suite:
        if isinstance(test, unittest.BaseTestSuite):
            yield from discovered_ids(test, directory, pattern)
        elif isinstance(test, unittest.TestCase):
            case_class = type(test)
            name = '.'.join((case_class.__module__, case_class.__qualname__, test._testMethodName))
            match = ID.fullmatch(name)
            if match is None:
                continue
            module, _, method = match.groups()
            source = directory / (module + '.py')
            loaded_module = sys.modules.get(module)
            if (not fnmatch.fnmatchcase(source.name, pattern)
                    or getattr(loaded_module, '__file__', None) is None
                    or method not in vars(case_class) or not callable(getattr(case_class, method))):
                continue
            if (Path(loaded_module.__file__).resolve() == source
                    and source.resolve() == source and source.is_file()):
                yield id(test), (test, name)


def failure_ids(result, discovered):
    ids = []
    failed_tests = [test for test, _ in result.failures + result.errors] + result.unexpectedSuccesses
    for test in failed_tests:
        parent = test.test_case if isinstance(test, unittest.case._SubTest) else test
        match = discovered.get(id(parent))
        if match is None or match[0] is not parent or match[1] in ids:
            continue
        ids.append(match[1])
        if len(ids) == MAX_FAILURE_IDS:
            break
    return ids


def main(pattern):
    # Reserve the original stdout for the machine report. Test output goes to stderr.
    with os.fdopen(os.dup(sys.stdout.fileno()), 'w', encoding='utf-8') as report_stream:
        os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
        run_suite(pattern, report_stream)


def run_suite(pattern, report_stream):
    class ReportingRunner(unittest.TextTestRunner):
        def run(self, suite):
            discovered = dict(discovered_ids(suite, Path('tests').resolve(), pattern))
            result = super().run(suite)
            report = {
                'tests': result.testsRun,
                'skipped': len(result.skipped),
                'ids': failure_ids(result, discovered),
            }
            print(REPORT_PREFIX + json.dumps(report, separators=(',', ':')), file=report_stream)
            return result

    # Let the standard CLI own discovery and exit behavior.
    args = [sys.argv[0], 'discover', '-s', 'tests', '-p', pattern, '-v']
    unittest.main(module=None, argv=args, testRunner=ReportingRunner)


if __name__ == '__main__':
    main(sys.argv[1])
