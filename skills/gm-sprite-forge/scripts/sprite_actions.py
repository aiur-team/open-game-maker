"""Choose a named animation that actually targets the model's bones."""


def choose_action(own, library, requested, bones):
    prefix = requested.lower()
    alternate = {'walk': 'walking', 'run': 'running'}.get(prefix)

    def eligible(action, candidate):
        name = action.name.lower()
        if name != candidate and not name.startswith(candidate + '_'):
            return False
        animated = {fc.data_path.split('"')[1] for fc in action.fcurves
                    if fc.data_path.startswith('pose.bones') and '"' in fc.data_path}
        return bool(bones) and len(animated & bones) >= 0.5 * len(bones)

    for name in (prefix, alternate):
        if name is None:
            continue
        candidates = [a for a in own if eligible(a, name)] or [a for a in library if eligible(a, name)]
        if candidates:
            return min(candidates, key=lambda a: (len(a.name), a.name))
    return None
