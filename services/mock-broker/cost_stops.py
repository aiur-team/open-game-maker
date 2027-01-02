"""What an admin paused on Settings > Budget (core #3721), read from the file the API writes (OGM_COST_STOPS_FILE). Asked before every paid call."""
import json, os

FILE = os.environ.get('OGM_COST_STOPS_FILE') or os.path.expanduser('~/.local/share/ogm/cost-stops.json')


def not_stopped(provider):
    """Refuse while this provider is paused. A file that cannot be read refuses too."""
    try:
        with open(FILE) as written:
            stopped = json.load(written)['stopped']
    except FileNotFoundError:
        return  # nothing was ever paused
    except (OSError, ValueError, KeyError, TypeError):
        stopped = [provider]
    if provider in stopped:
        raise RuntimeError('paused by an admin (%s); try again once it is back on' % provider)
