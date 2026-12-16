const tutorialDialog = document.querySelector("#tutorial-dialog");
const tutorialSteps = [...tutorialDialog.querySelectorAll(".tutorial-step")];
const tutorialBack = document.querySelector("#tutorial-back");
const tutorialNext = document.querySelector("#tutorial-next");
let tutorialStep = 0;

function showTutorialStep() {
  tutorialSteps.forEach((step, index) => {
    step.hidden = index !== tutorialStep;
  });
  document.querySelector("#tutorial-progress").textContent = `Step ${tutorialStep + 1} of ${tutorialSteps.length}`;
  tutorialBack.hidden = tutorialStep === 0;
  tutorialNext.textContent = tutorialStep === tutorialSteps.length - 1 ? "Get started" : "Next";
}

function openTutorial() {
  tutorialStep = 0;
  showTutorialStep();
  tutorialDialog.showModal();
}

document.querySelector("#tutorial-open").addEventListener("click", openTutorial);
tutorialBack.addEventListener("click", () => {
  tutorialStep -= 1;
  showTutorialStep();
  if (tutorialStep === 0) tutorialNext.focus();
});
tutorialNext.addEventListener("click", () => {
  if (tutorialStep === tutorialSteps.length - 1) {
    tutorialDialog.close();
  } else {
    tutorialStep += 1;
    showTutorialStep();
  }
});
document.querySelector("#tutorial-skip").addEventListener("click", () => tutorialDialog.close());
tutorialDialog.querySelector("[data-close]").addEventListener("click", () => tutorialDialog.close());
tutorialDialog.addEventListener("click", event => {
  if (event.target === tutorialDialog) tutorialDialog.close();
});
tutorialDialog.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.preventDefault();
    tutorialDialog.close();
  }
});
tutorialDialog.addEventListener("close", () => {
  try {
    localStorage.setItem("loop-tutorial-seen", "true");
  } catch (error) {
    console.error("Could not save tutorial preference:", error);
    const toast = document.querySelector("#toast");
    toast.textContent = "Tutorial preference could not be saved in this browser.";
    toast.classList.add("show");
    setTimeout(() => toast.classList.remove("show"), 2700);
  }
});

try {
  if (localStorage.getItem("loop-tutorial-seen") !== "true") openTutorial();
} catch (error) {
  console.error("Could not read tutorial preference:", error);
  openTutorial();
}
