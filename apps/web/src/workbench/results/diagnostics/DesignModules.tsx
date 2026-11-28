import { DESIGN_MODULES, ROADMAP_TODOS } from "./designConstants";

export function DesignModulePanel() {
  return (
    <div className="design-module-panel">
      <div className="module-card-header">
        <strong>Design modules</strong>
      </div>
      <p className="muted">All tools are visible, including TODO modules that still need data and code plumbing.</p>
      <div className="design-module-list">
        {DESIGN_MODULES.map((module) => (
          <div className={`design-module-card ${module.status}`} key={module.id}>
            <div className="module-card-header">
              <strong>{module.label}</strong>
              <span className={module.status === "usable" ? "module-badge active" : "module-badge planned"}>{module.status}</span>
            </div>
            <p>{module.description}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RoadmapTodoPanel() {
  return (
    <div className="roadmap-todo-panel">
      {ROADMAP_TODOS.map((item) => (
        <div className="roadmap-todo-card" key={item.label}>
          <strong>{item.label}</strong>
          <p>{item.description}</p>
        </div>
      ))}
    </div>
  );
}
