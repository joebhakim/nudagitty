import { sigmoid } from "../stats/links";
import { softplus } from "./math";
import type { Expression } from "./types";

export interface EvaluationContext {
  parameters: Record<string, number[]>;
  variables: Record<string, number>;
}

export function evaluateExpression(expression: Expression, context: EvaluationContext): number {
  switch (expression.kind) {
    case "constant": return expression.value;
    case "parameter": {
      const values = context.parameters[expression.parameterId];
      if (!values) throw new Error(`Unknown parameter ${expression.parameterId}.`);
      const index = expression.index ? Math.round(evaluateExpression(expression.index, context)) : 0;
      const value = values[index];
      if (value === undefined) throw new Error(`Parameter ${expression.parameterId} has no value at index ${index}.`);
      return value;
    }
    case "variable": {
      const value = context.variables[expression.variableId];
      if (value === undefined) throw new Error(`Variable ${expression.variableId} is unavailable in this row.`);
      return value;
    }
    case "indicator": return evaluateExpression(expression.value, context) === expression.level ? 1 : 0;
    case "add": return expression.values.reduce((sum, value) => sum + evaluateExpression(value, context), 0);
    case "multiply": return expression.values.reduce((product, value) => product * evaluateExpression(value, context), 1);
    case "subtract": return evaluateExpression(expression.left, context) - evaluateExpression(expression.right, context);
    case "divide": return evaluateExpression(expression.left, context) / evaluateExpression(expression.right, context);
    case "power": return evaluateExpression(expression.left, context) ** evaluateExpression(expression.right, context);
    case "negate": return -evaluateExpression(expression.value, context);
    case "exp": return Math.exp(evaluateExpression(expression.value, context));
    case "log": return Math.log(evaluateExpression(expression.value, context));
    case "log1p": return Math.log1p(evaluateExpression(expression.value, context));
    case "sqrt": return Math.sqrt(evaluateExpression(expression.value, context));
    case "abs": return Math.abs(evaluateExpression(expression.value, context));
    case "sin": return Math.sin(evaluateExpression(expression.value, context));
    case "sigmoid": return sigmoid(evaluateExpression(expression.value, context));
    case "softplus": return softplus(evaluateExpression(expression.value, context));
  }
}

export function expressionParameterIds(expression: Expression): Set<string> {
  const found = new Set<string>();
  visitExpression(expression, (current) => {
    if (current.kind === "parameter") found.add(current.parameterId);
  });
  return found;
}

export function expressionVariableIds(expression: Expression): Set<string> {
  const found = new Set<string>();
  visitExpression(expression, (current) => {
    if (current.kind === "variable") found.add(current.variableId);
  });
  return found;
}

export function visitExpression(expression: Expression, visitor: (expression: Expression) => void): void {
  visitor(expression);
  switch (expression.kind) {
    case "constant":
    case "variable": return;
    case "parameter": if (expression.index) visitExpression(expression.index, visitor); return;
    case "add":
    case "multiply": expression.values.forEach((value) => visitExpression(value, visitor)); return;
    case "subtract":
    case "divide":
    case "power": visitExpression(expression.left, visitor); visitExpression(expression.right, visitor); return;
    default: visitExpression(expression.value, visitor);
  }
}
