#pragma once

enum CardAccess { CARD_UNKNOWN, CARD_DENIED, CARD_ALLOWED };

enum DoorState {
  DOOR_IDLE_CLOSED,
  DOOR_OPENING,
  DOOR_HOLD_OPEN,
  DOOR_CLOSING
};

struct DoorController {
  Servo& servo;
  const char* name;
  int closedAngle;
  int openAngle;
  int currentAngle;
  DoorState state = DOOR_IDLE_CLOSED;
  unsigned long lastStepMs = 0;
  unsigned long holdUntilMs = 0;
};
