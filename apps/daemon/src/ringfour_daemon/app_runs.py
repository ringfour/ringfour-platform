"""Durable hosted run dispatch; accepted commands never imply observed running."""

import asyncio
import hashlib
import json
import logging
import sqlite3
import traceback
import uuid
from contextlib import closing
from datetime import UTC, datetime

import httpx
from jsonschema import ValidationError

from . import (
    agent_inventory,
    app_installations,
    app_storage,
    app_validation,
    operations,
)
from .agent_inventory import utc_now
from .app_engine import ACTIVE, EngineError
from .db import connect

logger = logging.getLogger(__name__)
