import {
  TaskDetailRoute,
  type TaskDetailRouteProps,
} from "../../../tasks/task-detail-route";

export default function TaskOverlayPage(props: TaskDetailRouteProps) {
  return <TaskDetailRoute {...props} overlay />;
}
