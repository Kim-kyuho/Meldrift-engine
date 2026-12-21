import os
import app.core.db as database
from . import utils
from ..core.db import Session, engine as eng
from typing import TypeAlias

__all__ = ["UserService", "MAX_USERS"]

MAX_USERS = 10
counter = 0
UserId: TypeAlias = int


# Stored user.
@dataclass
class User:
    name: str


class UserService(Base):
    limit = 5

    def __init__(self, repo: Session):
        self.repo = repo
        self.count = 0

    @property
    def size(self) -> int:
        return self.count

    async def find(self, user_id: UserId) -> User:
        global counter
        counter += 1
        self.count += 1
        return helper(self.repo.get(user_id), MAX_USERS)


def helper(value, limit):
    slug = utils.slugify(value)
    return slug or eng
