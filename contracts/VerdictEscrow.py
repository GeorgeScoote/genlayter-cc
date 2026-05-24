# { "Depends": "py-genlayer:test" }
from genlayer import *


class VerdictEscrow(gl.Contract):
    # dict: task_id -> task_data
    tasks: dict

    def __init__(self):
        self.tasks = {}

    # ── Create ──────────────────────────────────────────────────────────────
    @gl.public.write
    def create_task(
        self, task_id: str, title: str, criteria: str, amount: str, deadline: str
    ) -> None:
        caller = str(gl.message.sender_address)
        if task_id in self.tasks:
            raise Exception("Task already exists")
        self.tasks[task_id] = {
            "task_id": task_id,
            "title": title,
            "criteria": criteria,
            "amount": amount,
            "deadline": deadline,
            "creator": caller,
            "claimed_by": "",
            "delivery": "",
            "status": "open",
            "verdict_passed": False,
            "verdict_reason": "",
            "confidence": 0,
        }

    # ── Claim ────────────────────────────────────────────────────────────────
    @gl.public.write
    def claim_task(self, task_id: str) -> None:
        caller = str(gl.message.sender_address)
        if task_id not in self.tasks:
            raise Exception("Task not found")
        task = dict(self.tasks[task_id])
        if task["status"] != "open":
            raise Exception("Task is not open for claiming")
        if task["creator"] == caller:
            raise Exception("Publisher cannot claim their own task")
        task["claimed_by"] = caller
        task["status"] = "claimed"
        self.tasks[task_id] = task

    # ── Submit delivery ──────────────────────────────────────────────────────
    @gl.public.write
    def submit_work(self, task_id: str, delivery: str) -> None:
        caller = str(gl.message.sender_address)
        if task_id not in self.tasks:
            raise Exception("Task not found")
        task = dict(self.tasks[task_id])
        if task["status"] not in ("open", "claimed"):
            raise Exception("Task cannot accept submissions in its current state")
        if task["creator"] == caller:
            raise Exception("Publisher cannot submit delivery for their own task")
        if task["claimed_by"] and task["claimed_by"] != caller:
            raise Exception("Task is already claimed by another contractor")
        task["claimed_by"] = caller
        task["delivery"] = delivery
        task["status"] = "submitted"
        self.tasks[task_id] = task

    # ── Judge (AI verdict) ───────────────────────────────────────────────────
    @gl.public.write
    def judge_task(self, task_id: str) -> None:
        caller = str(gl.message.sender_address)
        if task_id not in self.tasks:
            raise Exception("Task not found")
        task = dict(self.tasks[task_id])
        if task["creator"] != caller:
            raise Exception("Only the task creator can trigger the verdict")
        if task["status"] != "submitted":
            raise Exception("Task must have a delivery before it can be judged")

        prompt = (
            "You are an impartial escrow judge for a freelance task platform.\n"
            "Evaluate whether the contractor's delivery fully satisfies the acceptance criteria.\n"
            "Be strict but fair. A vague or incomplete delivery should FAIL.\n\n"
            f"Task Title: {task['title']}\n"
            f"Acceptance Criteria:\n{task['criteria']}\n\n"
            f"Contractor Delivery:\n{task['delivery']}\n\n"
            "Respond in EXACTLY this format (nothing else):\n"
            "VERDICT: PASS\n"
            "CONFIDENCE: 85\n"
            "REASON: Your 2-4 sentence explanation here.\n\n"
            "Use PASS if delivery meets criteria, FAIL if it does not."
        )
        answer = gl.nondet.exec_prompt(prompt)

        # ── Parse verdict ──
        passed = False
        for line in answer.split("\n"):
            stripped = line.strip()
            if stripped.upper().startswith("VERDICT:"):
                verdict_val = stripped.split(":", 1)[1].strip().upper()
                passed = verdict_val.startswith("PASS")
                break
        else:
            lower = answer.lower()
            passed = "pass" in lower[:120] and "fail" not in lower[:60]

        # ── Parse confidence ──
        confidence = 0
        for line in answer.split("\n"):
            stripped = line.strip()
            if stripped.upper().startswith("CONFIDENCE:"):
                raw_num = stripped.split(":", 1)[1].strip().split()[0].rstrip("%/")
                try:
                    val = int(raw_num)
                    if 0 <= val <= 100:
                        confidence = val
                except Exception:
                    pass
                break
        if confidence == 0:
            confidence = 82 if passed else 77

        # ── Parse reason ──
        reason_lines = []
        collecting = False
        for line in answer.split("\n"):
            stripped = line.strip()
            if stripped.upper().startswith("REASON:"):
                reason_lines.append(stripped.split(":", 1)[1].strip())
                collecting = True
            elif collecting and stripped:
                reason_lines.append(stripped)
        reason = " ".join(reason_lines).strip() if reason_lines else answer.strip()

        task["verdict_passed"] = passed
        task["confidence"] = confidence
        task["verdict_reason"] = reason
        task["status"] = "judged_pass" if passed else "judged_fail"
        self.tasks[task_id] = task

    # ── Read helpers ─────────────────────────────────────────────────────────
    @gl.public.view
    def get_task(self, task_id: str) -> str:
        if task_id not in self.tasks:
            raise Exception("Task not found")
        t = self.tasks[task_id]

        def esc(s: str) -> str:
            return str(s).replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ").replace("\r", "")

        passed_str = "true" if t["verdict_passed"] else "false"
        return (
            "{"
            f'"id":"{esc(t["task_id"])}",'
            f'"title":"{esc(t["title"])}",'
            f'"criteria":"{esc(t["criteria"])}",'
            f'"amount":"{esc(t["amount"])}",'
            f'"deadline":"{esc(t["deadline"])}",'
            f'"creator":"{esc(t["creator"])}",'
            f'"claimed_by":"{esc(t["claimed_by"])}",'
            f'"delivery":"{esc(t["delivery"])}",'
            f'"status":"{esc(t["status"])}",'
            f'"verdict_passed":{passed_str},'
            f'"verdict_reason":"{esc(t["verdict_reason"])}",'
            f'"confidence":{t["confidence"]}'
            "}"
        )

    @gl.public.view
    def get_task_ids(self) -> str:
        ids = list(self.tasks.keys())
        return "[" + ",".join(f'"{i}"' for i in ids) + "]"
