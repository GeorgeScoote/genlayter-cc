# { "Depends": "py-genlayer:test" }
from genlayer import *


class VerdictEscrow(gl.Contract):
    task_id: str
    title: str
    criteria: str
    amount: str
    deadline: str
    delivery: str
    status: str
    verdict_passed: bool
    verdict_reason: str
    confidence: str

    def __init__(self):
        self.task_id = ""
        self.title = ""
        self.criteria = ""
        self.amount = ""
        self.deadline = ""
        self.delivery = ""
        self.status = "empty"
        self.verdict_passed = False
        self.verdict_reason = ""
        self.confidence = "0"

    @gl.public.write
    def create_task(self, task_id: str, title: str, criteria: str, amount: str, deadline: str) -> None:
        self.task_id = task_id
        self.title = title
        self.criteria = criteria
        self.amount = amount
        self.deadline = deadline
        self.delivery = ""
        self.status = "open"
        self.verdict_passed = False
        self.verdict_reason = ""
        self.confidence = "0"

    @gl.public.write
    def submit_work(self, task_id: str, delivery: str) -> None:
        if task_id != self.task_id:
            raise Exception("Task not found")
        self.delivery = delivery
        self.status = "submitted"

    @gl.public.write
    def judge_task(self, task_id: str) -> None:
        if task_id != self.task_id:
            raise Exception("Task not found")

        prompt = (
            "Judge whether this delivery satisfies the criteria. "
            "Answer with yes or no, then a short reason.\n"
            f"Title: {self.title}\n"
            f"Criteria: {self.criteria}\n"
            f"Delivery: {self.delivery}"
        )
        answer = gl.nondet.exec_prompt(prompt)

        self.verdict_passed = "yes" in answer.lower()
        self.confidence = "75"
        self.verdict_reason = answer
        self.status = "judged_pass" if self.verdict_passed else "judged_fail"

    @gl.public.view
    def get_task(self, task_id: str) -> str:
        if task_id != self.task_id:
            raise Exception("Task not found")

        passed = "true" if self.verdict_passed else "false"
        reason = self.verdict_reason.replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")
        title = self.title.replace("\\", "\\\\").replace('"', '\\"')
        criteria = self.criteria.replace("\\", "\\\\").replace('"', '\\"')
        delivery = self.delivery.replace("\\", "\\\\").replace('"', '\\"')

        return (
            "{"
            f'"id":"{self.task_id}",'
            f'"title":"{title}",'
            f'"criteria":"{criteria}",'
            f'"amount":"{self.amount}",'
            f'"deadline":"{self.deadline}",'
            f'"delivery":"{delivery}",'
            f'"status":"{self.status}",'
            f'"verdict_passed":{passed},'
            f'"verdict_reason":"{reason}",'
            f'"confidence":"{self.confidence}"'
            "}"
        )
