"""Run note builds in parallel with the results of a sequential run."""

from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import heapq
import os
from pathlib import Path
import re
import sys


class JobsError(ValueError):
    """The requested number of parallel jobs is not a positive integer."""


def parse_jobs(value):
    try:
        jobs = int(value)
    except (TypeError, ValueError):
        jobs = 0
    if jobs < 1:
        raise JobsError(f"expected a positive number of parallel jobs, not {value!r}")
    return jobs


def default_jobs():
    """Use TEX_SITE_JOBS, or else the CPUs available to this process."""
    value = os.environ.get("TEX_SITE_JOBS", "").strip()
    if value:
        return parse_jobs(value)
    try:
        return max(1, len(os.sched_getaffinity(0)))
    except AttributeError:
        return os.cpu_count() or 1


def mentioned_notes(sources):
    """Map each note to the other notes whose stems occur in its source as words.

    A word here is not preceded or followed by a letter, digit, underscore
    or hyphen.  This covers \\externaldocument, \\input, graphics and links,
    and may name more notes than the source really reads.
    """
    stems = {Path(name).stem: name for name in sources}
    mentions = {}
    for name, text in sources.items():
        found = set()
        for stem, other in stems.items():
            if other != name and stem in text and re.search(
                    r"(?<![\w-])" + re.escape(stem) + r"(?![\w-])", text):
                found.add(other)
        mentions[name] = found
    return mentions


def run_ordered(names, related, job, jobs, *, interrupt=None, output=None):
    """Run JOB for each of NAMES, in that order as far as RELATED notes see.

    RELATED maps a name to the names that it must not run alongside.  Of two
    related names, the later one starts only after the earlier one has
    finished, so each job sees the same files as in a sequential run.  JOB
    returns (RESULT, LOG); the logs are written to OUTPUT in the order of
    NAMES, whatever the number of jobs.  The results come back in that order.
    INTERRUPT is called when the run stops early, before waiting for the
    running jobs.
    """
    names = list(names)
    output = output or sys.stdout
    position = {name: index for index, name in enumerate(names)}
    earlier = [set() for _ in names]
    for index, name in enumerate(names):
        for other in related.get(name, ()):
            other_index = position.get(other)
            if other_index is not None and other_index != index:
                earlier[max(index, other_index)].add(min(index, other_index))
    successors = [[] for _ in names]
    for index, before in enumerate(earlier):
        for previous in sorted(before):
            successors[previous].append(index)
    waiting = [len(before) for before in earlier]

    results = [None] * len(names)
    logs = {}
    written = 0

    def write_ready():
        nonlocal written
        while written in logs:
            log = logs.pop(written)
            if hasattr(log, "report"):
                log.report()
            if log:
                output.flush()
                buffer = getattr(output, "buffer", None)
                if buffer is not None:
                    buffer.write(log)
                    buffer.flush()
                else:
                    output.write(log.decode("utf-8", "surrogateescape"))
                    output.flush()
            written += 1

    if jobs <= 1:
        for index, name in enumerate(names):
            results[index], logs[index] = job(name)
            write_ready()
        return results

    # Start the jobs with the longest chains of waiting jobs first.
    chain = [1] * len(names)
    for index in reversed(range(len(names))):
        chain[index] += max((chain[later] for later in successors[index]), default=0)
    ready = [(-chain[index], index) for index in range(len(names)) if not waiting[index]]
    heapq.heapify(ready)
    running = {}
    with ThreadPoolExecutor(max_workers=jobs) as executor:
        try:
            while ready or running:
                while ready and len(running) < jobs:
                    _, index = heapq.heappop(ready)
                    running[executor.submit(job, names[index])] = index
                done, _ = wait(running, return_when=FIRST_COMPLETED)
                for future in sorted(done, key=running.get):
                    index = running.pop(future)
                    results[index], logs[index] = future.result()
                    for later in successors[index]:
                        waiting[later] -= 1
                        if not waiting[later]:
                            heapq.heappush(ready, (-chain[later], later))
                write_ready()
        except BaseException:
            if interrupt:
                interrupt()
            for future in running:
                future.cancel()
            # Keep the logs of finished jobs for the report.
            for index in sorted(logs):
                written = index
                write_ready()
            raise
    return results
