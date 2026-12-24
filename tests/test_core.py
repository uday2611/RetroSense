import time
import pytest
import numpy as np
from retrosense.models import Calibration, Reading
from retrosense.store import Store, threshold_level, freshness, analytics
from retrosense.synthetic import defaults, ground_truth, render
from retrosense.vision import NeedleDetector


def cal_at(start, end, clockwise):
    def point(a):
        return (.5+.4*np.cos(np.deg2rad(a)), .5+.4*np.sin(np.deg2rad(a)))
    return Calibration(id="test", name="Test pressure", unit="bar", center=(.5,.5),
        minimum_tick=point(start), maximum_tick=point(end), clockwise=clockwise,
        minimum=0, maximum=10, warning=7, critical=9)


@pytest.mark.parametrize("start,end,direction,mid", [(315,45,True,0),(45,315,False,0),(90,270,True,180),(270,90,False,180)])
def test_directed_wraparound(start,end,direction,mid):
    cal=cal_at(start,end,direction)
    assert cal.value_at(start,500,500) == pytest.approx(0)
    assert cal.value_at(mid,500,500) == pytest.approx(5)
    assert cal.value_at(end,500,500) == pytest.approx(10)
    assert cal.value_at((mid+180)%360,500,500) is None


def test_invalid_sweep():
    cal=cal_at(0,5,True)
    with pytest.raises(ValueError):
        cal.geometry(500,500)


def test_calibration_reload(tmp_path, monkeypatch):
    from retrosense.edge import Edge
    monkeypatch.setenv("RETROSENSE_CALIBRATIONS", str(tmp_path/"calibrations.json"))
    edge=Edge()
    edge.frame=render(5)
    cal=defaults()[0].model_copy(update={"id":"custom-demo","name":"My calibrated dial"})
    response=edge.calibrate(cal,save=True)
    assert response["reading"]["value"]==pytest.approx(ground_truth(5)[0],abs=.2)
    loaded=Edge()
    assert loaded.calibrations["custom-demo"]==cal
    assert len(loaded.calibrations)==3


def test_hysteresis():
    levels = []
    prior = "normal"
    for value in [6,7.1,6.9,8.6,8.3,8.1,6.8,6.6]:
        prior = threshold_level(value,prior,7,8.5,.3)
        levels.append(prior)
    assert levels == ["normal","warning","warning","critical","critical","warning","warning","normal"]


def reading(i, timestamp, value, gauge_id="demo-pressure"):
    return Reading(event_id=f"r{i}",gauge_id=gauge_id,captured_at=timestamp,source="synthetic",
                   status="fresh" if value is not None else "unreadable",value=value,quality=.9 if value is not None else .05,reason="test")


def test_persistence_idempotency_reset_and_copilot(tmp_path):
    now=time.time()
    path=tmp_path/"test.sqlite"
    store=Store(path)
    demo=defaults()[0]
    real=demo.model_copy(update={"id":"real","demo":False})
    store.register(demo)
    store.register(real)
    for i,value in enumerate([5,7.2,7.4,9,None,8.9]):
        r=reading(i,now-6+i,value)
        store.ingest(r)
        store.ingest(r)
    store.ingest(reading(9,now-1,4,"real"))
    restored=Store(path)
    snapshot=restored.snapshot(now)
    gauge=next(g for g in snapshot["gauges"] if g["id"]==demo.id)
    assert len(gauge["history"])==6
    assert gauge["history"][4]["value"] is None
    assert [e["level"] for e in snapshot["events"]]==["critical","warning"]
    result=restored.copilot("What was the peak pressure in the last 10 minutes?",now)
    assert result["evidence"][0]["value"]==9
    assert result["samples"]==6
    assert restored.copilot("कौन सा गेज सीमा के सबसे करीब है?",now)["evidence"][0]["value"]==8.9
    restored.reset_demo()
    assert [g["id"] for g in restored.snapshot(now)["gauges"]]==["real"]
    assert restored.snapshot(now)["events"]==[]


def test_status_and_analytics():
    assert freshness({"status":"fresh","captured_at":100},101)=="fresh"
    assert freshness({"status":"unreadable","captured_at":100},101)=="unreadable"
    assert freshness({"status":"fresh","captured_at":100},105)=="stale"
    assert freshness({"status":"fresh","captured_at":100},112)=="offline"
    history=[{"value":2+i*.5,"captured_at":100+i} for i in range(12)]
    data=analytics(history,defaults()[0].model_dump(),111,"fresh")
    assert data["rate"]==pytest.approx(30)
    assert data["eta"]==pytest.approx(2)
    assert analytics(history,defaults()[0].model_dump(),120,"stale")["eta"] is None
    assert analytics(history[:3],defaults()[0].model_dump(),103,"fresh")["eta"] is None


@pytest.mark.parametrize("t",[0,4,8,12,16,25,30,35])
def test_synthetic_clean(t):
    frame=render(t)
    for index,cal in enumerate(defaults()):
        result=NeedleDetector().read(frame,cal,t,smooth=False)
        assert result.value is not None, result.reason
        assert result.value==pytest.approx(ground_truth(t)[index],abs=.02*(cal.maximum-cal.minimum))


@pytest.mark.parametrize("t",[19,21,23])
def test_degradation_is_independent(t):
    frame=render(t)
    pressure,temp=defaults()
    assert NeedleDetector().read(frame,pressure,t).value is None
    assert NeedleDetector().read(frame,temp,t).value is not None
