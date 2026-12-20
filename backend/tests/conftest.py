import os
import tempfile

# Testler gerçek veritabanına dokunmasın: içe aktarmadan önce geçici dosya.
_tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp.name}"
os.environ["ADMIN_TOKEN"] = "t"

import pytest  # noqa: E402
from app.db import Base, SessionLocal, engine, init_db  # noqa: E402
from app.plans import seed_plans  # noqa: E402


@pytest.fixture
def s():
    Base.metadata.drop_all(engine)
    init_db()
    with SessionLocal() as session:
        seed_plans(session)
        yield session
