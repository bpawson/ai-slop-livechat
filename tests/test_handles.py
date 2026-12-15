"""Chatter names in long videos (found by server/scripts/loadtest.py on a 3-hour video): drive-by viewers used to
exhaust a style's handle space, after which every new name cost 40,000 tries and could repeat an existing chatter's
name, so the chat editor refused to save the creator's own chat ("Two chatters are both called ...")."""
import random
import re
import time

import pytest

from slopchat import generate, settings


@pytest.mark.parametrize("style", ["wholesome", "sportscaster", "brainrot"])
def test_drive_bys_never_repeat_a_name_even_when_the_style_runs_out(style):
    st = settings.load_style(style)
    crowd = generate.build_crowd(st, 30, random.Random(1))
    d = generate.DriveBys(st, random.Random(2), crowd, share=1.0, grow=True)
    t0 = time.process_time()
    for k in range(2500):  # more one-off viewers than a 3-hour video at a big audience
        d.maybe(k * 5.0)
    names = [u["name"].lower() for u in crowd]
    assert len(crowd) > 1500 and len(names) == len(set(names))
    assert all(len(u["name"]) <= 22 for u in crowd)       # the editor's MAX_USER
    assert time.process_time() - t0 < 20                  # was minutes of CPU once the space was used up


def test_a_normal_crowd_is_unchanged_and_has_no_look_alikes():
    st = settings.load_style("wholesome")
    a = generate.build_crowd(st, 30, random.Random(7))
    b = generate.build_crowd(st, 30, random.Random(7))
    assert [u["name"] for u in a] == [u["name"] for u in b]  # seeded: reruns stay stable
    keys = [re.sub(r"[^a-z]", "", u["name"].lower()) for u in a]
    assert len(keys) == len(set(keys))                        # look-alikes are still avoided while it's cheap


def test_make_handles_respects_names_already_taken():
    st = settings.load_style("wholesome")
    taken = {n.lower() for n in generate.make_handles(st, 200, random.Random(3))}
    keys = {re.sub(r"[^a-z]", "", n) for n in taken}
    more = generate.make_handles(st, 300, random.Random(4), keys, taken_names=set(taken))
    assert not {n.lower() for n in more} & taken and len({n.lower() for n in more}) == 300
