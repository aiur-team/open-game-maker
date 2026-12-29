PYTHON ?= python3
AUDIO_PYTHON := scripts/py/audio/.venv/bin/python
DRIVE_SYNC_PYTHON := scripts/py/drive-sync/.venv/bin/python

.PHONY: test test-py test-py-models venv-audio venv-drive-sync py-compile check-workers

test: test-py

test-py:
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I -m unittest discover -s scripts/meta/skill-usage -p 'test_*.py'
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/py/drive-sync/test_drive_sync.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_audit.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_check_glb.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_kaykit_clip_words.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_render_spec.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_set_critic.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_pack_watch.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_smallscaleint_ui_audit.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_smallscaleint_subjects.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_env_variety_inventory.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/assets/test_env_variety_validate.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/py/audio/test_labels.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/py/audio/test_style_montages.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/py/audio/test_pixabay_cards.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/py/audio/test_sfx_library.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/py/audio/test_music_clips.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-trailer/scripts/test_trailer.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/py/maps/test_layout_fields.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I scripts/py/maps/test_search_clip.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_fal3d.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_sampling.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_posekey.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_guard_walk.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_trim_bvh.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_blade.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_route_media_broker.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_recipe.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-sprite-forge/tests/test_pixel_scale.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I skills/gm-vfx/tests/test_efkgen.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I services/mock-broker/test_mock_broker.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I services/mock-broker/test_reference_count.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I services/mock-broker/test_image_cost.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I services/mock-broker/test_bakeoff_spend.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I services/mock-broker/test_provenance.py
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -I services/mock-broker/test_content_rule.py
	$(MAKE) py-compile

test-py-models:
	@test -x "$(AUDIO_PYTHON)" || { \
		echo "missing $(AUDIO_PYTHON); run 'make venv-audio'" >&2; \
		exit 1; \
	}
	PYTHONDONTWRITEBYTECODE=1 $(AUDIO_PYTHON) -I -m pytest scripts/py/audio scripts/py/maps -p no:cacheprovider

venv-audio:
	$(PYTHON) -m venv scripts/py/audio/.venv
	$(AUDIO_PYTHON) -m pip install -r scripts/py/audio/requirements.txt

venv-drive-sync:
	$(PYTHON) -m venv scripts/py/drive-sync/.venv
	$(DRIVE_SYNC_PYTHON) -m pip install -r scripts/py/drive-sync/requirements.txt

py-compile:
	PYTHONDONTWRITEBYTECODE=1 $(PYTHON) -m compileall -q scripts/py

check-workers:
	$(PYTHON) -I -c "import json, os; workers = json.load(open('scripts/py/workers.json'))['workers']; [os.stat(worker[key]) for worker in workers.values() for key in ('dir', 'requirements')]; [worker['python'].startswith(worker['venv'] + '/') or exit(f'{name}: python is outside venv') for name, worker in workers.items()]"
